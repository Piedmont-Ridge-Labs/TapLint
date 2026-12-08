import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { AnnotatedViolation } from './types.js';

function escapeXml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/**
 * Draws numbered red bounding boxes (#1, #2, #3, ...) onto a captured Android PNG screenshot
 * using sharp + an SVG overlay vector layer at the failing nodes' exact pixel coordinates.
 */
export async function annotateScreenshot(
  inputPngPath: string,
  outputPngPath: string,
  violations: AnnotatedViolation[],
): Promise<void> {
  fs.mkdirSync(path.dirname(outputPngPath), { recursive: true });

  const image = sharp(inputPngPath);
  const meta = await image.metadata();
  const width = meta.width ?? 1080;
  const height = meta.height ?? 2400;

  const overlayShapes = violations
    .map((v) => {
      const left = Math.max(2, Math.min(v.bounds.left, width - 4));
      const top = Math.max(2, Math.min(v.bounds.top, height - 4));
      const boxW = Math.max(24, Math.min(v.bounds.right - v.bounds.left, width - left - 2));
      const boxH = Math.max(24, Math.min(v.bounds.bottom - v.bounds.top, height - top - 2));

      const badgeSize = 44;
      const badgeX = Math.max(4, Math.min(left - 6, width - badgeSize - 4));
      const badgeY = Math.max(4, top - badgeSize / 2);
      const labelText = escapeXml(`#${v.id}`);

      return `
        <rect
          x="${left}" y="${top}" width="${boxW}" height="${boxH}"
          rx="8" ry="8"
          fill="rgba(217, 45, 32, 0.12)"
          stroke="#D92D20"
          stroke-width="6"
          stroke-dasharray="14 8"
        />
        <rect
          x="${badgeX}" y="${badgeY}" width="${badgeSize}" height="${badgeSize}"
          rx="6" ry="6"
          fill="#D92D20"
          stroke="#FFFFFF"
          stroke-width="3"
        />
        <text
          x="${badgeX + badgeSize / 2}" y="${badgeY + badgeSize / 2 + 8}"
          text-anchor="middle"
          fill="#FFFFFF"
          font-family="monospace"
          font-size="22"
          font-weight="700"
        >${labelText}</text>
      `;
    })
    .join('\n');

  const svgOverlay = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      ${overlayShapes}
    </svg>`,
  );

  await image
    .composite([{ input: svgOverlay, top: 0, left: 0 }])
    .png()
    .toFile(outputPngPath);
}

/**
 * Generates a realistic 1080x2400 synthetic screenshot of CheckoutScreen for `taplint demo`
 * so the sharp bounding-box annotator and HTML VPAT report can be verified without an AVD.
 */
export async function generateSyntheticDemoScreenshot(
  outputPngPath: string,
  fontScale: number,
): Promise<void> {
  fs.mkdirSync(path.dirname(outputPngPath), { recursive: true });
  const isLarge = fontScale >= 1.8;
  const btnText = isLarge ? 'Confirm &amp; Pay Co-Pay ($3' : 'Confirm &amp; Pay Co-Pay ($35.00)';
  const btnFontSize = isLarge ? 56 : 36;

  const svg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="1080" height="2400" viewBox="0 0 1080 2400">
      <rect width="1080" height="2400" fill="#F6F7F9"/>
      <rect width="1080" height="280" fill="#FFFFFF"/>
      <line x1="0" y1="280" x2="1080" y2="280" stroke="#E4E6EB" stroke-width="2"/>
      <text x="64" y="96" font-family="sans-serif" font-size="34" font-weight="600" fill="#333333">9:41</text>
      <text x="860" y="96" font-family="monospace" font-size="30" fill="#555555">5G API 35</text>
      <text x="64" y="205" font-family="sans-serif" font-size="48" font-weight="700" fill="#111111">CivicCare Co-Pay</text>
      <text x="64" y="250" font-family="sans-serif" font-size="30" fill="#555555">Municipal Health Portal</text>

      <!-- #2 Unlabeled IconButton -->
      <rect x="920" y="168" width="112" height="112" rx="16" fill="#F4F4F4"/>
      <path d="M976 196v44m-18-16 18 18 18-18M950 256h52" stroke="#111111" stroke-width="6" fill="none" stroke-linecap="round"/>

      <!-- Clinic Visit Card -->
      <rect x="56" y="330" width="968" height="220" rx="20" fill="#FFFFFF" stroke="#E4E6EB" stroke-width="2"/>
      <text x="96" y="395" font-family="sans-serif" font-size="28" font-weight="600" fill="#1A4BE0">Clinic visit</text>
      <text x="96" y="455" font-family="sans-serif" font-size="40" font-weight="700" fill="#111111">Dr. Hannah Lind · Primary Care</text>
      <text x="96" y="510" font-family="sans-serif" font-size="32" fill="#444444">Thu, Dec 10 · 10:30 AM · Room 204</text>

      <!-- Fee Breakdown Card + #1 32dp target -->
      <rect x="56" y="590" width="968" height="430" rx="20" fill="#FFFFFF" stroke="#E4E6EB" stroke-width="2"/>
      <text x="96" y="665" font-family="sans-serif" font-size="38" font-weight="700" fill="#111111">Co-Pay Breakdown</text>
      <circle cx="908" cy="638" r="44" fill="#F0F2F5"/>
      <text x="908" y="652" text-anchor="middle" font-family="sans-serif" font-size="36" font-weight="700" fill="#444444">i</text>
      <line x1="96" y1="715" x2="984" y2="715" stroke="#EEEEEE" stroke-width="2"/>
      <text x="96" y="785" font-family="sans-serif" font-size="34" fill="#444444">Office visit co-pay</text>
      <text x="984" y="785" text-anchor="end" font-family="monospace" font-size="34" fill="#111111">$35.00</text>
      <text x="96" y="855" font-family="sans-serif" font-size="34" fill="#444444">Portal fee</text>
      <text x="984" y="855" text-anchor="end" font-family="monospace" font-size="34" fill="#147A4C">$0.00</text>
      <line x1="96" y1="900" x2="984" y2="900" stroke="#EEEEEE" stroke-width="2"/>
      <text x="96" y="970" font-family="sans-serif" font-size="38" font-weight="700" fill="#111111">Total due</text>
      <text x="984" y="970" text-anchor="end" font-family="monospace" font-size="38" font-weight="700" fill="#111111">$35.00</text>

      <!-- #3 Low Contrast Refund Notice (#999999 on #FFFFFF) -->
      <rect x="56" y="1240" width="968" height="160" rx="16" fill="#FFFFFF" stroke="#E4E6EB" stroke-width="2"/>
      <text x="92" y="1305" font-family="sans-serif" font-size="32" fill="#999999">Co-pay is refundable up to 24h before your scheduled clinic visit.</text>
      <text x="92" y="1358" font-family="sans-serif" font-size="32" fill="#999999">Receipts sync with your patient record.</text>

      <!-- #4 Clipped Primary Button (height 40dp -> 110px @ 2.75x density) -->
      <rect x="56" y="1790" width="968" height="110" rx="16" fill="#1A4BE0"/>
      <text x="540" y="1860" text-anchor="middle" font-family="sans-serif" font-size="${btnFontSize}" font-weight="600" fill="#FFFFFF">${btnText}</text>
    </svg>
  `);

  await sharp(svg).png().toFile(outputPngPath);
}
