import NfcManager, { Ndef, NfcError, NfcTech, type NdefRecord } from 'react-native-nfc-manager';

import type { BridgeRecord } from './webBridge';

export type ReadOutcome =
  | { kind: 'records'; records: BridgeRecord[] }
  /** 사용자가 닫았거나 시간이 지나 끝난 경우. 오류로 알리지 않는다. */
  | { kind: 'cancelled' }
  | { kind: 'failed' };

let started = false;
let reading = false;

/** 이 기기에서 NFC를 쓸 수 있는지 확인하고, 쓸 수 있으면 준비해 둔다. */
export async function prepareNfc(): Promise<boolean> {
  try {
    const supported = await NfcManager.isSupported();
    if (supported && !started) {
      await NfcManager.start();
      started = true;
    }
    return supported;
  } catch {
    return false;
  }
}

/** iOS의 NFC 읽기 창을 띄워 NDEF 태그를 한 번 읽는다. */
export async function readTagOnce(): Promise<ReadOutcome> {
  if (reading) {
    return { kind: 'cancelled' };
  }
  reading = true;

  try {
    await NfcManager.requestTechnology(NfcTech.Ndef, {
      alertMessage: '휴대폰 윗부분을 NFC 스티커에 가까이 대주세요.',
    });
    const tag = await NfcManager.getTag();
    const records = (tag?.ndefMessage ?? [])
      .map(toBridgeRecord)
      .filter((record): record is BridgeRecord => record !== null);

    if (records.length === 0) {
      return { kind: 'failed' };
    }
    await NfcManager.setAlertMessageIOS('NFC 태그를 읽었습니다.').catch(() => undefined);
    return { kind: 'records', records };
  } catch (error) {
    if (
      error instanceof NfcError.UserCancel ||
      error instanceof NfcError.Timeout ||
      error instanceof NfcError.SystemBusy
    ) {
      return { kind: 'cancelled' };
    }
    return { kind: 'failed' };
  } finally {
    reading = false;
    await NfcManager.cancelTechnologyRequest().catch(() => undefined);
  }
}

function toBridgeRecord(record: NdefRecord): BridgeRecord | null {
  try {
    if (Ndef.isType(record, Ndef.TNF_WELL_KNOWN, Ndef.RTD_URI)) {
      const text = Ndef.uri.decodePayload(Uint8Array.from(record.payload));
      return text ? { recordType: 'url', text } : null;
    }
    if (Ndef.isType(record, Ndef.TNF_WELL_KNOWN, Ndef.RTD_TEXT)) {
      const text = Ndef.text.decodePayload(Uint8Array.from(record.payload));
      return text ? { recordType: 'text', text } : null;
    }
    if (record.tnf === Ndef.TNF_ABSOLUTE_URI) {
      // 절대 URI 형식은 주소가 payload가 아니라 type 필드에 들어 있다.
      const text = typeof record.type === 'string' ? record.type : String.fromCharCode(...record.type);
      return text ? { recordType: 'url', text } : null;
    }
    return null;
  } catch {
    return null;
  }
}
