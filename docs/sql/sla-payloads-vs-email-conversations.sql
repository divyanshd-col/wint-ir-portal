-- Compare what robylon_webhook_payloads says about each email ticket (last 30 days)
-- with what email_conversations says. Read-only. Run in a psql / SQL console.
-- One row per ticket (chat_id) that had any webhook event in the window.

WITH ev AS (
  SELECT
    w.chat_id,
    min(w.received_at)                                         AS first_event_at,
    -- first reply by a human agent (AI replies excluded)
    min(m.sent_at) FILTER (WHERE w.event_type = 'REPLY_SENT'
                             AND upper(w.payload->>'handled_by') = 'HUMAN')   AS first_human_reply_at,
    -- latest message from a customer (incoming, not @wintwealth.com)
    max(m.sent_at) FILTER (WHERE w.event_type = 'NEW_MESSAGE'
                             AND m.message_type = 'incoming' AND NOT m.is_staff) AS last_customer_msg_at,
    -- latest agent message (reply, or incoming mail from @wintwealth.com)
    max(m.sent_at) FILTER (WHERE (w.event_type = 'REPLY_SENT' AND m.message_type = 'reply')
                              OR (w.event_type = 'NEW_MESSAGE' AND m.message_type = 'incoming' AND m.is_staff)) AS last_agent_msg_at,
    max(w.received_at) FILTER (WHERE w.event_type = 'TICKET_CLOSED')            AS last_closed_event_at,
    (array_agg(w.payload->'data'->>'new_status' ORDER BY w.received_at DESC)
       FILTER (WHERE w.event_type = 'STATUS_CHANGED'
                 AND w.payload->'data'->>'new_status' IS NOT NULL))[1]          AS latest_robylon_status
  FROM robylon_webhook_payloads w
  CROSS JOIN LATERAL (
    SELECT w.payload->'data'->'message'->>'message_type' AS message_type,
           COALESCE((w.payload->'data'->'message'->>'created_at')::timestamptz, w.received_at) AS sent_at,
           COALESCE(w.payload->'data'->'message'->>'from_email', '') ILIKE '%@wintwealth.com'  AS is_staff
  ) m
  WHERE w.source = 'email'
    AND w.received_at >= now() - interval '30 days'
  GROUP BY w.chat_id
),
cmp AS (
  SELECT
    ev.*,
    e.id                AS conv_id,
    e.status            AS conv_status,
    e.created_at        AS conv_created_at,
    e.first_response_at AS conv_first_response_at,
    e.closed_at         AS conv_closed_at,
    -- closed per payloads = a TICKET_CLOSED event after the customer's last message
    (ev.last_closed_event_at IS NOT NULL
       AND (ev.last_customer_msg_at IS NULL OR ev.last_closed_event_at >= ev.last_customer_msg_at)) AS payload_says_closed,
    -- answered per payloads = an agent message after the customer's last message
    (ev.last_agent_msg_at IS NOT NULL
       AND (ev.last_customer_msg_at IS NULL OR ev.last_agent_msg_at >= ev.last_customer_msg_at))    AS payload_says_answered
  FROM ev
  LEFT JOIN email_conversations e ON e.chat_id = ev.chat_id
)

-- 1) SUMMARY: how often does email_conversations disagree with the payloads?
SELECT
  count(*)                                                                         AS tickets_in_payloads,
  count(*) FILTER (WHERE conv_id IS NULL)                                          AS missing_in_email_conversations,
  count(*) FILTER (WHERE conv_id IS NOT NULL AND payload_says_closed
                     AND conv_status <> 'CLOSED')                                  AS closed_in_payloads_not_in_conv,
  count(*) FILTER (WHERE conv_status = 'OPEN' AND payload_says_answered
                     AND NOT payload_says_closed)                                  AS conv_open_but_agent_replied_last,
  count(*) FILTER (WHERE first_human_reply_at IS NOT NULL AND conv_first_response_at IS NULL) AS conv_missing_first_response,
  count(*) FILTER (WHERE first_human_reply_at IS NOT NULL AND conv_first_response_at IS NOT NULL
                     AND abs(extract(epoch FROM conv_first_response_at - first_human_reply_at)) > 60) AS first_response_differs_gt_1min
FROM cmp;

-- 2) DETAIL: list the disagreeing tickets (uncomment to run instead of the summary)
-- SELECT chat_id, conv_status, payload_says_closed, payload_says_answered, latest_robylon_status,
--        first_human_reply_at, conv_first_response_at, last_customer_msg_at, last_agent_msg_at, last_closed_event_at
-- FROM cmp
-- WHERE conv_id IS NULL
--    OR (payload_says_closed AND conv_status <> 'CLOSED')
--    OR (conv_status = 'OPEN' AND payload_says_answered AND NOT payload_says_closed)
--    OR (first_human_reply_at IS NOT NULL AND conv_first_response_at IS NOT NULL
--        AND abs(extract(epoch FROM conv_first_response_at - first_human_reply_at)) > 60)
-- ORDER BY last_customer_msg_at DESC NULLS LAST
-- LIMIT 100;
