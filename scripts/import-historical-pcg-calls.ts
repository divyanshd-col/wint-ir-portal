import './_load-env';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Pool } from 'pg';
import { isPcgExcludedInternalPhone } from '../lib/pcg/excluded-numbers';

/**
 * Phase 1: Import historical Runo PCG calls from CSV into `pcg_call_recordings`.
 *
 * Usage:
 *   npx tsx scripts/import-historical-pcg-calls.ts [--dry-run] [--csv="Runo calls db - Sheet1.csv"]
 *
 * Guarantees no AI evaluation is triggered:
 *   - Backdates `created_at` and `updated_at` to `start_time`
 *   - Sets `category_source = 'historical_import'` (excluded by process-pcg-evaluations cron)
 *   - Uses `ON CONFLICT (call_id) DO NOTHING` so re-runs are idempotent
 */

function parseCsv(content: string): Record<string, string>[] {
  const text = content.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  const records: Record<string, string>[] = [];
  for (let r = 1; r < rows.length; r++) {
    const vals = rows[r];
    if (vals.length === 1 && vals[0].trim() === '') continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = (vals[c] ?? '').trim();
    }
    records.push(obj);
  }
  return records;
}

/** Parse "DD-MM-YYYY HH:MM" (or with :SS) as IST (+05:30) into ISO string. */
function parseIstDateTime(raw: string): string | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) {
    const d = new Date(raw);
    return isNaN(d.getTime()) ? null : d.toISOString();
  }
  const [, dd, mm, yyyy, hh, min, ss = '00'] = m;
  const iso = `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}+05:30`;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const csvArg = args.find((a) => a.startsWith('--csv='));
  const csvPath = csvArg
    ? csvArg.split('=').slice(1).join('=')
    : join(process.cwd(), 'Runo calls db - Sheet1.csv');

  console.log(`Reading CSV: ${csvPath}`);
  const rawCsv = readFileSync(csvPath, 'utf-8');
  const rows = parseCsv(rawCsv);
  console.log(`Parsed ${rows.length} rows.`);

  const mapped = rows
    .map((r) => {
      const callId = (r['Call Id'] || '').trim();
      if (!callId) return null;

      const phoneNumber = r['Phone']?.trim() || null;
      const isInternal = isPcgExcludedInternalPhone(phoneNumber);
      const startTime = parseIstDateTime(r['Call Start Date']);
      const durationSeconds = Math.max(0, parseInt(r['Duration (in Sec)'] || '0', 10) || 0);
      const recordingUrl = r['Call Recording']?.trim() || null;
      const agentName = r['Caller Name']?.trim() || null;

      return {
        call_id: callId,
        caller_id: r['Caller ID']?.trim() || null,
        called_by: agentName,
        agent_name: agentName,
        customer_id: r['Customer Id']?.trim() || null,
        phone_number: phoneNumber,
        user_phone: r['Caller Phone Number']?.trim() || null,
        process_id: null as string | null,
        call_type: r['Call Type']?.trim() || null,
        tag: r['Call Tag']?.trim() || null,
        duration_seconds: durationSeconds,
        recording_url: recordingUrl,
        start_time: startTime,
        created_at_time: startTime,
        created_at: startTime || new Date('2026-07-01T00:00:00+05:30').toISOString(),
        updated_at: startTime || new Date('2026-07-01T00:00:00+05:30').toISOString(),
        call_category: isInternal ? 'internal_personal' : (r['Status']?.trim() || null),
        call_nature: isInternal ? 'non_client' : 'client',
        exclusion_reason: isInternal ? 'Internal company number' : null,
        category_source: 'historical_import',
        raw_payload: JSON.stringify(r),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  console.log(`Valid rows to insert: ${mapped.length}`);
  if (mapped.length > 0) {
    console.log('Sample mapped row:', {
      ...mapped[0],
      raw_payload: '(jsonb)',
    });
  }

  if (dryRun) {
    console.log('--dry-run set, exiting without DB writes.');
    return;
  }

  const connectionString =
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.POSTGRES_URL ||
    process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('POSTGRES_URL_NON_POOLING / POSTGRES_URL / DATABASE_URL is not set');
  }

  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
  });

  try {
    const BATCH_SIZE = 250;
    let totalInserted = 0;
    const cols = [
      'call_id', 'caller_id', 'called_by', 'agent_name', 'customer_id',
      'phone_number', 'user_phone', 'process_id', 'call_type', 'tag',
      'duration_seconds', 'recording_url', 'start_time', 'created_at_time',
      'created_at', 'updated_at', 'call_category', 'call_nature',
      'exclusion_reason', 'category_source', 'raw_payload',
    ];

    for (let i = 0; i < mapped.length; i += BATCH_SIZE) {
      const batch = mapped.slice(i, i + BATCH_SIZE);
      const values: any[] = [];
      const placeholders: string[] = [];

      batch.forEach((item, idx) => {
        const base = idx * cols.length;
        const rowPlaceholders = cols.map((_, cIdx) =>
          cIdx === cols.length - 1 ? `$${base + cIdx + 1}::jsonb` : `$${base + cIdx + 1}`
        );
        placeholders.push(`(${rowPlaceholders.join(', ')})`);
        values.push(
          item.call_id,
          item.caller_id,
          item.called_by,
          item.agent_name,
          item.customer_id,
          item.phone_number,
          item.user_phone,
          item.process_id,
          item.call_type,
          item.tag,
          item.duration_seconds,
          item.recording_url,
          item.start_time,
          item.created_at_time,
          item.created_at,
          item.updated_at,
          item.call_category,
          item.call_nature,
          item.exclusion_reason,
          item.category_source,
          item.raw_payload
        );
      });

      const sql = `
        INSERT INTO pcg_call_recordings (${cols.join(', ')})
        VALUES ${placeholders.join(',\n')}
        ON CONFLICT (call_id) DO NOTHING
      `;

      const res = await pool.query(sql, values);
      totalInserted += res.rowCount || 0;
      if ((i / BATCH_SIZE) % 5 === 0 || i + BATCH_SIZE >= mapped.length) {
        console.log(`Processed ${Math.min(i + BATCH_SIZE, mapped.length)}/${mapped.length} rows (inserted so far: ${totalInserted})`);
      }
    }

    const verify = await pool.query(
      `SELECT COUNT(*) AS cnt, MIN(start_time) AS min_start, MAX(start_time) AS max_start
       FROM pcg_call_recordings
       WHERE category_source = 'historical_import'`
    );
    console.log('Verification:', verify.rows[0]);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Import failed:', err);
  process.exit(1);
});
