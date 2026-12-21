/**
 * BleLockBoxAdapter: connects to DIY Chastity Lock Box (ESP32-S3 + DS3231 + MG90S)
 * over Web Bluetooth (Bluefy / WebBLE / Chrome) to add penalty time or read lock status.
 */
export const BLE_LOCKBOX_UUID = {
  SERVICE: "d7000101-5e1f-4b00-9c00-000000000001",
  CMD_CHAR: "d7000102-5e1f-4b00-9c00-000000000001",
  STATUS_CHAR: "d7000103-5e1f-4b00-9c00-000000000001",
};

export class BleLockBoxAdapter {
  constructor() {
    this.device = null;
    this.cmdChar = null;
    this.connected = false;
    this.remainingSec = 0;
    this.onStatusChange = () => {};
  }

  async connect() {
    if (!navigator.bluetooth) {
      throw new Error("Web Bluetooth недоступен (используйте Bluefy/WebBLE на iPhone)");
    }
    this.device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [BLE_LOCKBOX_UUID.SERVICE] }],
      optionalServices: [BLE_LOCKBOX_UUID.SERVICE],
    });
    this.device.addEventListener("gattserverdisconnected", () => {
      this.connected = false;
      this.onStatusChange(false);
    });
    const server = await this.device.gatt.connect();
    const service = await server.getPrimaryService(BLE_LOCKBOX_UUID.SERVICE);
    this.cmdChar = await service.getCharacteristic(BLE_LOCKBOX_UUID.CMD_CHAR);
    try {
      const statusChar = await service.getCharacteristic(BLE_LOCKBOX_UUID.STATUS_CHAR);
      await statusChar.startNotifications();
      statusChar.addEventListener("characteristicvaluechanged", (e) => {
        const dv = e.target.value;
        if (dv && dv.byteLength >= 4) this.remainingSec = dv.getUint32(0, true);
      });
    } catch (_) {}
    this.connected = true;
    this.onStatusChange(true);
  }

  async addPenaltySeconds(seconds) {
    if (!this.connected || !this.cmdChar) return false;
    const buf = new ArrayBuffer(5);
    const dv = new DataView(buf);
    dv.setUint8(0, 0x10); // 0x10 = ADD_TIME
    dv.setUint32(1, Math.max(0, Math.round(seconds)), true);
    await this.cmdChar.writeValue(buf);
    return true;
  }
}
