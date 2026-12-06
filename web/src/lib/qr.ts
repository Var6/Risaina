import qrcode from 'qrcode-generator';

/**
 * A QR code drawn on the device as one SVG path, with no network service. Uses `qrcode-generator`
 * (Kazuhiko Arase, MIT, no dependencies). Error correction "M" survives a smudged printout or a phone
 * screen's glare.
 */
export interface QrMatrix {
  /** Modules per side, without the quiet zone. */
  size: number;
  /** One path in module units: draw it in a viewBox of `-4 -4 size+8 size+8` for the 4-module quiet zone. */
  path: string;
  isDark: (row: number, col: number) => boolean;
}

export function qrMatrix(text: string): QrMatrix {
  const qr = qrcode(0, 'M');
  // The links are ASCII, so byte mode encodes them exactly.
  qr.addData(text, 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  let path = '';
  for (let row = 0; row < size; row++) {
    let col = 0;
    while (col < size) {
      if (!qr.isDark(row, col)) {
        col++;
        continue;
      }
      // Join a run of dark modules into one rectangle: smaller markup, no hairline seams.
      const start = col;
      while (col < size && qr.isDark(row, col)) col++;
      path += `M${start} ${row}h${col - start}v1h${start - col}z`;
    }
  }
  return { size, path, isDark: (row, col) => qr.isDark(row, col) };
}
