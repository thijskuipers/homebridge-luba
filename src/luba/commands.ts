/**
 * LUBA command numbers, ported from the Lunatone LUBADevKit
 * (`luba_protocol/commands.py`) and the LUBA Protocol specification.
 *
 * Answer/response command numbers are the request number + 1.
 */
export enum LubaCommand {
  QueryDeviceInfo = 32,
  AnswerQueryDeviceInfo = 33,
  QueryDeviceDescriptor = 40,
  AnswerQueryDeviceDescriptor = 41,
  ReadWriteSettings = 42,
  AnswerReadWriteSettings = 43,
  ReadStatus = 44,
  AnswerReadStatus = 45,
  EventMessage = 49,
  Add16BitDaliFrameToTxBuffer = 52,
  AnswerAdd16BitDaliFrameToTxBuffer = 53,
}
