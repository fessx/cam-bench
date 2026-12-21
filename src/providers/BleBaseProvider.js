/**
 * BleBaseProvider: Web Bluetooth (Bluefy / WebBLE / Chrome) client for ESP32-S3 Sensor Base.
 * Binary 10-byte notification packet (little-endian):
 *   [0..1] uint16 depthPctX10 (0..1000 -> 0.0..100.0%)
 *   [2..3] uint16 depthMm     (0..500 mm)
 *   [4..5] int16  forceGrams  (-5000..5000 g from HX711)
 *   [6]    uint8  tofZonesHit (0..64 active VL53L8CX zones -> hand vs head check)
 *   [7]    uint8  flags       (bit0: valid, bit1: contact, bit2: narrowObject/hand)
 *   [8..9] uint16 seq
 */
export const BLE_BASE_UUID = {
  SERVICE: "d7000001-5e1f-4b00-9c00-000000000001",
  TELEMETRY_CHAR: "d7000002-5e1f-4b00-9c00-000000000001",
  CMD_CHAR: "d7000003-5e1f-4b00-9c00-000000000001",
};

export class BleBaseProvider {
  constructor() {
    this.device = null;
    this.server = null;
    this.cmdChar = null;
    this.connected = false;
    this.lastPacketTs = 0;
    this.state = {
      depthPct: 0,
      depthMm: 0,
      forceGrams: 0,
      tofZonesHit: 0,
      flags: 0,
    };
    this.onStatusChange = () => {};
  }

  static isSupported() {
    return typeof navigator !== "undefined" && !!navigator.bluetooth;
  }

  async connect() {
    if (!BleBaseProvider.isSupported()) {
      throw new Error("Web Bluetooth не поддерживается в этом браузере. На iPhone откройте PWA через Bluefy или WebBLE.");
    }
    this.device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [BLE_BASE_UUID.SERVICE] }],
      optionalServices: [BLE_BASE_UUID.SERVICE],
    });
    this.device.addEventListener("gattserverdisconnected", () => {
      this.connected = false;
      this.onStatusChange(false);
    });
    this.server = await this.device.gatt.connect();
    const service = await this.server.getPrimaryService(BLE_BASE_UUID.SERVICE);
    const telChar = await service.getCharacteristic(BLE_BASE_UUID.TELEMETRY_CHAR);
    try {
      this.cmdChar = await service.getCharacteristic(BLE_BASE_UUID.CMD_CHAR);
    } catch (_) {
      this.cmdChar = null;
    }
    await telChar.startNotifications();
    telChar.addEventListener("characteristicvaluechanged", (e) => this._onPacket(e.target.value));
    this.connected = true;
    this.onStatusChange(true);
  }

  async tare() {
    if (!this.cmdChar) return;
    await this.cmdChar.writeValue(new Uint8Array([0x01])); // 0x01 = Tare HX711 + zero ToF
  }

  disconnect() {
    if (this.device && this.device.gatt && this.device.gatt.connected) {
      this.device.gatt.disconnect();
    }
    this.connected = false;
    this.onStatusChange(false);
  }

  _onPacket(dv) {
    if (!dv || dv.byteLength < 8) return;
    this.state.depthPct = dv.getUint16(0, true) / 10;
    this.state.depthMm = dv.getUint16(2, true);
    this.state.forceGrams = dv.getInt16(4, true);
    this.state.tofZonesHit = dv.getUint8(6);
    this.state.flags = dv.getUint8(7);
    this.lastPacketTs = performance.now();
  }

  read() {
    return {
      connected: this.connected,
      lastPacketTs: this.lastPacketTs,
      ...this.state,
    };
  }
}
