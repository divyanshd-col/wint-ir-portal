export interface RobyMessage {
  sender?: string;
  content?: string;
  role?: string;
  text?: string;
  timestamp?: string;
  sender_name?: string;
  agent_name?: string;
  sender_type?: string;
  agent_type?: string;
  buttons?: any;
  is_private?: boolean;
  is_internal?: boolean;
}

/**
 * Robylon message times are IST with no year ("Dec 25, 12:06 PM"). `near` is a known time in the
 * same chat (its start or close); the message gets the year that puts it closest to that.
 */
export function parseRobyTimestamp(ts: string, near: string | Date, fallbackVal: string = ''): string {
  try {
    const match = (ts || '').match(/^(\w+)\s+(\d+),\s+(\d+):(\d+)\s+(AM|PM)$/);
    if (!match) return fallbackVal;
    const [, mon, day, hr, min, ampm] = match;
    let hour = parseInt(hr, 10);
    if (ampm === 'PM' && hour !== 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;
    const months: Record<string, number> = {
      Jan:0, Feb:1, Mar:2, Apr:3, May:4, Jun:5,
      Jul:6, Aug:7, Sep:8, Oct:9, Nov:10, Dec:11,
    };
    const monthIdx = months[mon];
    if (monthIdx === undefined) return fallbackVal;
    const parsed = new Date(near).getTime();
    const ref = Number.isNaN(parsed) ? Date.now() : parsed;
    const refYear = new Date(ref).getUTCFullYear();
    const times = [refYear - 1, refYear, refYear + 1].map(
      y => Date.UTC(y, monthIdx, parseInt(day, 10), hour, parseInt(min, 10) - 330), // IST → UTC
    );
    return new Date(times.reduce((a, b) => (Math.abs(b - ref) < Math.abs(a - ref) ? b : a))).toISOString();
  } catch { return fallbackVal; }
}

const BOT_NAMES = new Set(['myra', 'bot', 'wint bot', 'wintbot', 'robylon ai']);

export function normalizeRobylonMessages(messages: any[], near?: string | Date): {
  transcriptText: string;
  timedMessages: Array<{ sender: string; content: string; timestamp?: string }>;
  transcriptForStorage: any[];
} {
  const lines: string[] = [];
  const timedMessages: Array<{ sender: string; content: string; timestamp?: string }> = [];
  const transcriptForStorage: any[] = [];

  if (!Array.isArray(messages)) {
    return { transcriptText: '', timedMessages: [], transcriptForStorage: [] };
  }

  for (const m of messages) {
    const sender = (m.sender || m.role || m.sender_name || '').trim();
    const content = (m.content || m.text || '').trim();
    if (!content) continue;

    // Determine timestamp
    let isoTs: string | undefined;
    if (m.timestamp) {
      if (near !== undefined) {
        isoTs = parseRobyTimestamp(m.timestamp, near) || m.timestamp;
      } else {
        isoTs = m.timestamp;
      }
    }

    const senderLow = sender.toLowerCase();
    const isCustomer = senderLow === 'user' || senderLow === 'customer' || m.sender_type === 'customer';
    const isBot = BOT_NAMES.has(senderLow) || m.sender_type === 'bot';

    const isInternalNote =
      m.is_private === true ||
      m.is_internal === true ||
      m.is_note === true ||
      m.type === 'note' ||
      m.sender_type === 'note' ||
      m.sender_type === 'internal' ||
      (sender || '').toLowerCase().includes('robylon') ||
      (m.sender_name || '').toLowerCase().includes('robylon') ||
      (m.agent_name || '').toLowerCase().includes('robylon') ||
      content.includes('slack.com/') ||
      content.startsWith('Internal Note:') ||
      content.startsWith('[Internal Note]') ||
      (/^\+?\d{10,12}$/.test(content.trim()) && !isCustomer && !isBot);

    if (isInternalNote) {
      lines.push(`Internal Note: ${content}`);
      transcriptForStorage.push({
        sender_type: 'agent',
        sender_name: 'Robylon AI',
        content,
        timestamp: isoTs,
        is_internal: true,
      });
      continue;
    }

    const low = content.toLowerCase();
    const isSystemActivity =
      m.sender_type === 'activity' ||
      low.includes('auto-assigned') ||
      low.includes('assigned by') ||
      low.includes('waiting to assign') ||
      low.includes('session expired') ||
      low.includes('whatsapp session expired');

    if (isSystemActivity) {
      transcriptForStorage.push({
        sender_type: 'activity',
        sender_name: 'system',
        content,
        timestamp: isoTs,
      });
      continue;
    }

    if (low.includes('please rate your experience') || m.buttons) {
      continue;
    }

    if (m.sender_name === 'Robylon AI' && m.sender_type === 'agent') {
      continue;
    }

    const role = isCustomer ? 'Customer' : isBot ? 'Bot' : 'Agent';
    const senderType = isCustomer ? 'customer' : isBot ? 'bot' : 'agent';

    lines.push(`${role}: ${content}`);
    timedMessages.push({ sender: sender || role, content, timestamp: isoTs });
    transcriptForStorage.push({
      sender_type: senderType,
      sender_name: sender || role,
      content,
      timestamp: isoTs,
    });
  }

  return {
    transcriptText: lines.join('\n'),
    timedMessages,
    transcriptForStorage,
  };
}

export function messagesToTranscript(messages: RobyMessage[]): string {
  return normalizeRobylonMessages(messages).transcriptText;
}

export function transcriptFromJsonb(messages: any[]): string {
  return normalizeRobylonMessages(messages).transcriptText;
}

export function extractAgentName(messages: any[]): string {
  const nonAgents = new Set(['user', 'bot', 'myra', 'system', '']);
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const sender  = (m.sender || m.role || '').trim();
    if (nonAgents.has(sender.toLowerCase())) continue;
    const content = (m.content || m.text || '').toLowerCase();
    if (
      content.includes('auto-assigned') ||
      content.includes('assigned by') ||
      content.includes('waiting to assign') ||
      content.includes('session expired')
    ) continue;
    return sender;
  }
  return '';
}

const QUERY_STOPWORDS = new Set((
  'the and for are but not you your yours with this that these those was were have has had will would can could should shall '
  + 'from they them their there here what when where which who whom why how all any been being into out our ours its it\'s '
  + 'also just only very much more most some such than then too yes yeah okay sir madam maam hello thank thanks please sorry '
  + 'one two get got let say said see know like want need able about over under again once ill i\'ll i\'m we\'re you\'re '
  + 'dont don\'t didnt didn\'t doesnt doesn\'t cant can\'t its isnt isn\'t wont won\'t haan acha accha theek ji nahi kya hai'
).split(' '));

/**
 * KB search words from a transcript in any label format ("Customer: …", "[INVESTOR]: …", "[IR_EXECUTIVE]: …"): every speaker,
 * speaker labels and filler words dropped, each word once in first-seen order (so "form 121" stays a phrase for the phrase boost).
 * Both sides count: P1 checks what the rep stated, so their words must reach the KB search too.
 */
export function extractQueryFromTranscript(transcript: string, maxTerms = 150): string {
  const words = transcript.toLowerCase()
    .replace(/^\s*(\[[^\]]*\]|[a-z_ ]{2,20}):/gm, ' ')
    .match(/[a-z0-9][a-z0-9'&./-]*[a-z0-9]|[a-z0-9]/g) || [];
  const seen = new Set<string>();
  for (const w of words) {
    if (w.length > 2 && !QUERY_STOPWORDS.has(w)) seen.add(w);
    if (seen.size >= maxTerms) break;
  }
  return [...seen].join(' ');
}
