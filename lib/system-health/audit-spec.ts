/**
 * What a normal day of incoming data looks like. The daily audit compares against this.
 *
 * Change it in the same PR that changes a webhook integration.
 * `keys`: payload keys, top level and `data.*`. A trailing `?` marks one that is not on every payload.
 */

export interface MustHave {
  /** Dot path into the payload. `a|b` passes if either is present. */
  path: string;
  /** SQL condition on `payload` limiting which rows need the field. */
  when?: string;
  /** Share of rows allowed to be empty before it is a warning. Default 0. */
  maxShare?: number;
}

export interface EventSpec {
  table: 'robylon_webhook_payloads' | 'pcg_webhook_payloads';
  source: string;
  event: string;
  label: string;
  /** Working days without a single payload before the feed counts as down. */
  maxSilentDays: number;
  mustHave: MustHave[];
  keys: string;
}

const ENVELOPE = 'chat_id counts created_at data event_id event_type handled_by human_agent_info org_id requester_info ticket_id ticket_provider';
const CHATBOT = `${ENVELOPE} chatbot_id client_user_info`;
const EMAIL = `${CHATBOT} channel_info data.session_id`;

const cxChat = (event: string, keys: string, mustHave: MustHave[]): EventSpec =>
  ({ table: 'robylon_webhook_payloads', source: 'chat', event, label: `CX chat ${event}`, maxSilentDays: 1, keys, mustHave });

const emailEvents: { event: string; keys: string; mustHave: MustHave[] }[] = [
  { event: 'TICKET_CREATED', keys: `${EMAIL} data.intents data.properties`, mustHave: [{ path: 'ticket_id' }, { path: 'requester_info' }] },
  { event: 'NEW_MESSAGE', keys: `${EMAIL} data.csat_response_id data.from_forwardee data.is_csat_reply data.message data.message_id data.sender_type`, mustHave: [{ path: 'data.message' }, { path: 'data.message_id' }] },
  // About 13% of replies carry no agent today.
  { event: 'REPLY_SENT', keys: `${EMAIL} data.message data.message_id data.properties`, mustHave: [{ path: 'data.message' }, { path: 'data.message_id' }, { path: 'human_agent_info', maxShare: 0.25 }] },
  { event: 'INTERNAL_NOTE_ADDED', keys: `${EMAIL} data.message data.message_id data.private`, mustHave: [{ path: 'data.message' }] },
  { event: 'STATUS_CHANGED', keys: `${EMAIL} data.new_status data.old_status data.properties`, mustHave: [{ path: 'data.new_status' }] },
  { event: 'TICKET_CLOSED', keys: `${EMAIL} data.closure_reason data.intents data.properties data.transcript`, mustHave: [{ path: 'ticket_id' }] },
];

const DOUBLETICK_CALL = 'agentName agentNumber callDirection callEndedAt callId callStartedAt callStatus campaignId channel channelNumber chatId chatMessageId customerId customerName customerNumber customerUserId declinedBy deviceId disposition durationInSeconds endedBy event failedReason failureReason from isChatAssigned isNewCaller pickedBy recordingUrl rejectedBy to triggeredVia wabaNumber';

// Calls that nobody has picked up yet carry no agentName.
const UNANSWERED_CALL = DOUBLETICK_CALL.replace('agentName ', 'agentName? ');

const doubletickCall = (event: string, mustHave: MustHave[], keys = DOUBLETICK_CALL): EventSpec =>
  ({ table: 'pcg_webhook_payloads', source: 'doubletick', event, label: `PCG WhatsApp ${event}`, maxSilentDays: 1, keys, mustHave });

const RUNO_CALL = 'callId calledBy callerId createdAt customerId duration name phoneNumber processId startTime tag triggerType type userPhone';

const runo = (event: string, maxSilentDays: number, keys: string, mustHave: MustHave[]): EventSpec =>
  ({ table: 'pcg_webhook_payloads', source: 'runo', event, label: `PCG Runo ${event}`, maxSilentDays, keys, mustHave });

const runoCallFields: MustHave[] = [{ path: 'callId' }, { path: 'phoneNumber' }, { path: 'calledBy' }, { path: 'startTime' }];
const callIds: MustHave[] = [{ path: 'callId' }, { path: 'customerNumber' }];

// CX chat STATUS_CHANGED, REPLY_SENT, NEW_MESSAGE, TICKET_CREATED and INTERNAL_NOTE_ADDED
// stopped after 29 Sep 2026 on purpose, so they are not listed.
export const EVENT_SPECS: EventSpec[] = [
  cxChat('TICKET_CLOSED', `${CHATBOT} data.closure_reason data.intents data.properties data.session_id data.transcript`,
    // Bot-only chats carry no human_agent_info, so it is not required here.
    [{ path: 'chat_id' }, { path: 'data.transcript' }, { path: 'requester_info' }]),
  cxChat('CLASSIFICATION_UPDATED', `${CHATBOT} data.classifications data.session_id`, [{ path: 'data.classifications' }]),
  cxChat('CSAT_SUBMITTED', `${CHATBOT} data.csat_response_id data.rating data.session_id`, [{ path: 'chat_id' }, { path: 'data.rating' }]),
  cxChat('PROPERTY_CHANGED', `${ENVELOPE} chatbot_id? client_user_info? data.property data.session_id retry_at? status? will_retry? workflow_execution_id?`, [{ path: 'data.property' }]),
  cxChat('CC_VOICE_CALL_COMPLETE', `${ENVELOPE} data.call_duration data.call_end_reason data.call_status data.ended_at data.execution_id data.extracted_entities data.intents data.phone_number data.properties data.recording_url data.request_id data.session_id data.started_at data.transcript data.user_turns retry_at status will_retry workflow_execution_id`,
    [
      { path: 'chat_id' },
      { path: 'data.phone_number' },
      { path: 'data.call_duration' },
      { path: 'data.recording_url', when: `payload #>> '{data,call_status}' = 'COMPLETED'`, maxShare: 0.02 },
    ]),

  ...emailEvents.map((e): EventSpec => ({ ...e, table: 'robylon_webhook_payloads', source: 'email', label: `CX email ${e.event}`, maxSilentDays: 1 })),
  // PCG email is a much smaller inbox.
  ...emailEvents.map((e): EventSpec => ({ ...e, table: 'pcg_webhook_payloads', source: 'robylon_email', label: `PCG email ${e.event}`, maxSilentDays: e.event === 'INTERNAL_NOTE_ADDED' ? 5 : 2 })),

  doubletickCall('CALL_OUTGOING_INITIATED', [{ path: 'callId' }]),
  doubletickCall('CALL_INCOMING_INITIATED', [{ path: 'callId' }], UNANSWERED_CALL),
  doubletickCall('CALL_ACCEPTED', [{ path: 'callId' }]),
  doubletickCall('CALL_ENDED', [...callIds, { path: 'agentName' }, { path: 'durationInSeconds' }, { path: 'recordingUrl', maxShare: 0.02 }]),
  doubletickCall('CALL_REJECTED', callIds, UNANSWERED_CALL),
  doubletickCall('CALL_MISSED', callIds, `${UNANSWERED_CALL} ringedTo?`),
  {
    table: 'pcg_webhook_payloads', source: 'doubletick', event: 'CHAT_EXPORT', label: 'PCG WhatsApp CHAT_EXPORT', maxSilentDays: 1,
    mustHave: [{ path: 'dtMessageId|messageId', when: `payload ? 'message'` }],
    keys: 'assignedTo? callbackData? channelType? closeConversation? contact? customerHandle? customerId? customerName? customerPhone? dtCustomerId? dtLastMessageId? dtMessageId? dtPairedMessageId? dtPairedMessageMetadata? dtPairedTemplateId? dtPairedTemplateLanguage? dtPairedTemplateName? failMessage? from? integrationType? isAgentOffline? isChatOpenAfterCustomerMessage? isFirstDailyMessageFromCustomer? isFirstMessage? lastMessageOrigin? message? messageId? metaBusinessPortfolioId? metaMessageId? pairedMessageId? parentUserId? receivedAt? sentBy? status? statusTimestamp? templateId? templateName? templateVariableValues? to userId? username? wabaNumber?',
  },

  runo('OUTGOING', 1, RUNO_CALL, runoCallFields),
  runo('AUDIO_RECORDING', 1, 'callId processId recordingUrl', [{ path: 'callId' }, { path: 'recordingUrl' }]),
  runo('INCOMING', 3, `${RUNO_CALL} crmInteractionId?`, runoCallFields),
  runo('MISSED', 3, RUNO_CALL, runoCallFields),
];
