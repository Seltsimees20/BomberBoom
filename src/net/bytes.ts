/** Minimal binary writer and reader, for the packets that are sent 30 - 60 times a second. */

export class Writer {
  private view = new DataView(new ArrayBuffer(4096));
  private at = 0;

  private room(n: number) {
    const at = this.at;
    this.at += n;
    if (this.at > this.view.byteLength) {
      const bigger = new Uint8Array(this.view.byteLength * 2);
      bigger.set(new Uint8Array(this.view.buffer));
      this.view = new DataView(bigger.buffer);
    }
    return at;
  }

  u8(v: number) {
    this.view.setUint8(this.room(1), v);
  }
  u16(v: number) {
    this.view.setUint16(this.room(2), v);
  }
  u32(v: number) {
    this.view.setUint32(this.room(4), v);
  }
  i32(v: number) {
    this.view.setInt32(this.room(4), v);
  }
  f32(v: number) {
    this.view.setFloat32(this.room(4), v);
  }
  f64(v: number) {
    this.view.setFloat64(this.room(8), v);
  }
  done() {
    return (this.view.buffer as ArrayBuffer).slice(0, this.at);
  }
}

export class Reader {
  private view: DataView;
  private at = 0;

  constructor(data: ArrayBuffer) {
    this.view = new DataView(data);
  }

  u8() {
    return this.view.getUint8((this.at += 1) - 1);
  }
  u16() {
    return this.view.getUint16((this.at += 2) - 2);
  }
  u32() {
    return this.view.getUint32((this.at += 4) - 4);
  }
  i32() {
    return this.view.getInt32((this.at += 4) - 4);
  }
  f32() {
    return this.view.getFloat32((this.at += 4) - 4);
  }
  f64() {
    return this.view.getFloat64((this.at += 8) - 8);
  }
}
