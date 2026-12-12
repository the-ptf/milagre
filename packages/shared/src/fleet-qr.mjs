import QR from "qrcode/lib/core/qrcode.js";
export function fleetQr(text) {
  const { modules } = QR.create(text);
  const path = [];
  for (let row = 0; row < modules.size; row++)
    for (let col = 0; col < modules.size; col++) if (modules.get(row, col)) path.push(`M${col + 4} ${row + 4}h1v1h-1z`);
  return { size: modules.size + 8, path: path.join("") };
}
