/**
 * Parsing of LUBA EVENT MESSAGEs (command 49). With the event filter this
 * plugin configures (tick + line bytes present) the event data is laid out as
 * [tick, tick, line, status, ...payload]. The status byte packs an event TYPE
 * in bits 7-6 and an event INFO code in bits 5-0.
 *
 * Two event types matter here:
 *  - type 1: the answer to a DALI frame we sent (queries) — INFO says whether
 *    and how the gear answered.
 *  - type 2: a DALI frame received from the bus (sent by another controller) —
 *    INFO is the received bit count, payload holds the frame bytes.
 */
import { LubaCommand } from '../luba/commands.js';
import { LubaFrame } from '../luba/frame.js';

const STATUS_BYTE_INDEX = 3;
const EVENT_TYPE_SHIFT = 6; // bits 7-6
const EVENT_TYPE_MASK = 0x03;
const EVENT_INFO_MASK = 0x3f; // bits 5-0

const EVENT_TYPE_ANSWER = 1; // "response to a sent forward frame"
const EVENT_TYPE_RECEIVED = 2; // "DALI frame received from the bus"

/** Event INFO codes (bits 5-0) carried by an answer event. */
const ANSWER_NONE = 0; // no device answered / collision
const ANSWER_WITH_VALUE = 8; // an 8-bit data value follows
const ANSWER_YES = 0x3f; // backward frame received ("yes")
const ANSWER_VALUE_INDEX = 5;

/** For received-frame events, INFO is the bit count; 16 = a forward frame. */
const RECEIVED_16BIT_INFO = 16;
/** Received frame bytes follow the status byte: [address, dataOrLevel]. */
const RECEIVED_ADDRESS_INDEX = 4;
const RECEIVED_DATA_INDEX = 5;

export interface DaliAnswer {
  kind: 'value' | 'yes' | 'no' | 'other';
  value?: number;
}

function eventType(frame: LubaFrame): number | undefined {
  if (frame.command !== LubaCommand.EventMessage || frame.data.length <= STATUS_BYTE_INDEX) {
    return undefined;
  }
  return (frame.data[STATUS_BYTE_INDEX] >> EVENT_TYPE_SHIFT) & EVENT_TYPE_MASK;
}

/**
 * True when a frame is the LUBA EVENT MESSAGE that carries the answer to a sent
 * DALI frame (event type 1). Shared by the request matcher and the parser so
 * both agree on what counts as an answer.
 */
export function isDaliAnswer(frame: LubaFrame): boolean {
  return eventType(frame) === EVENT_TYPE_ANSWER;
}

/** Classify a DALI answer frame. Non-answer frames return `{ kind: 'other' }`. */
export function parseDaliAnswer(frame: LubaFrame): DaliAnswer {
  if (!isDaliAnswer(frame)) {
    return { kind: 'other' };
  }
  const eventInfo = frame.data[STATUS_BYTE_INDEX] & EVENT_INFO_MASK;
  switch (eventInfo) {
    case ANSWER_NONE:
      return { kind: 'no' };
    case ANSWER_WITH_VALUE:
      return { kind: 'value', value: frame.data[ANSWER_VALUE_INDEX] };
    case ANSWER_YES:
      return { kind: 'yes' };
    default:
      return { kind: 'other' };
  }
}

/**
 * Extract the raw bytes of a 16-bit DALI forward frame that another controller
 * sent on the bus (event type 2, INFO = 16 bits). Returns undefined for every
 * other frame, including 8-bit backward frames and 24-bit DALI-2 input-device
 * frames (different bit counts).
 */
export function parseReceivedDaliFrame(
  frame: LubaFrame,
): { addressByte: number; dataByte: number } | undefined {
  if (eventType(frame) !== EVENT_TYPE_RECEIVED || frame.data.length <= RECEIVED_DATA_INDEX) {
    return undefined;
  }
  if ((frame.data[STATUS_BYTE_INDEX] & EVENT_INFO_MASK) !== RECEIVED_16BIT_INFO) {
    return undefined;
  }
  return {
    addressByte: frame.data[RECEIVED_ADDRESS_INDEX],
    dataByte: frame.data[RECEIVED_DATA_INDEX],
  };
}
