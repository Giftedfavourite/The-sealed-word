import { formatLagosDate, formatLagosDateTime, formatPhoneDisplay } from '../shared/format';
import type { AdminParticipationEntry, PublicQuestion } from '../shared/types';

interface RenderResponsesImageOptions {
  platformName: string;
  question: PublicQuestion;
  submissions: AdminParticipationEntry[];
  includePhoneNumbers: boolean;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }

    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }

  return lines.length > 0 ? lines : [''];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Generates a high-resolution, WhatsApp/group-ready PNG data URL containing
 * the question header and all submitted participant names & choices.
 */
export function renderResponsesImageDataUrl(options: RenderResponsesImageOptions): string {
  const { platformName, question, submissions, includePhoneNumbers } = options;

  const LOGICAL_WIDTH = 1080;
  const SCALE = 2; // Crisp 2160px retina PNG for mobile & group sharing
  const PADDING_X = 64;
  const CONTENT_WIDTH = LOGICAL_WIDTH - PADDING_X * 2;
  const CARD_PADDING_X = 32;
  const CARD_PADDING_Y = 26;
  const CARD_GAP = 18;
  const RESPONSE_TEXT_WIDTH = CONTENT_WIDTH - CARD_PADDING_X * 2 - 58;

  // Measurement canvas
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) {
    throw new Error('Unable to initialize image renderer in this browser.');
  }

  // Measure title lines
  mCtx.font = '600 44px "Cormorant Garamond", Georgia, serif';
  const titleLines = wrapText(mCtx, `“${question.title}”`, CONTENT_WIDTH);

  // Measure each submission card
  mCtx.font = '500 22px "Plus Jakarta Sans", -apple-system, sans-serif';
  const measuredCards = submissions.map((entry) => {
    const responseLines = wrapText(mCtx, entry.responseText || '—', RESPONSE_TEXT_WIDTH);
    const metaHeight = includePhoneNumbers ? 56 : 34;
    const responseHeight = responseLines.length * 32;
    const cardHeight = CARD_PADDING_Y * 2 + metaHeight + 12 + responseHeight;
    return { entry, responseLines, cardHeight };
  });

  const headerHeight = 140 + titleLines.length * 54 + 92;
  const cardsTotalHeight =
    measuredCards.length === 0
      ? 140
      : measuredCards.reduce((sum, c) => sum + c.cardHeight, 0) +
        Math.max(0, measuredCards.length - 1) * CARD_GAP;
  const footerHeight = 96;
  const bodyTopPad = 44;
  const bodyBottomPad = 40;
  const totalHeight = headerHeight + bodyTopPad + cardsTotalHeight + bodyBottomPad + footerHeight;

  const canvas = document.createElement('canvas');
  canvas.width = LOGICAL_WIDTH * SCALE;
  canvas.height = totalHeight * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to render image canvas.');
  }

  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = 'top';

  // Background
  ctx.fillStyle = '#F7F7F9';
  ctx.fillRect(0, 0, LOGICAL_WIDTH, totalHeight);

  // Deep Navy Header Banner
  ctx.fillStyle = '#0B0332';
  ctx.fillRect(0, 0, LOGICAL_WIDTH, headerHeight);

  // Warm Orange Top Accent Bar
  ctx.fillStyle = '#FF904A';
  ctx.fillRect(0, 0, LOGICAL_WIDTH, 8);

  // Eyebrow / Platform Name
  ctx.fillStyle = '#FF904A';
  ctx.font = '600 16px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(platformName.toUpperCase(), PADDING_X, 54);

  // Total Count Pill-Free Right Metric
  const countLabel = `${submissions.length} ${submissions.length === 1 ? 'RESPONSE' : 'RESPONSES'}`;
  ctx.font = '600 16px "Plus Jakarta Sans", -apple-system, sans-serif';
  const countWidth = ctx.measureText(countLabel).width;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillText(countLabel, LOGICAL_WIDTH - PADDING_X - countWidth, 54);

  // Question Title
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 44px "Cormorant Garamond", Georgia, serif';
  let cursorY = 98;
  for (const line of titleLines) {
    ctx.fillText(line, PADDING_X, cursorY);
    cursorY += 54;
  }

  // Hairline Divider inside Header
  cursorY += 20;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(PADDING_X, cursorY, CONTENT_WIDTH, 1);

  // Dates Metadata Row
  cursorY += 22;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
  ctx.font = '500 16px "Plus Jakarta Sans", -apple-system, sans-serif';
  const dateLine = `Election: ${formatLagosDate(question.eventDate)}   ·   Reveal: ${formatLagosDateTime(question.revealAt)}`;
  ctx.fillText(dateLine, PADDING_X, cursorY);

  // Response Cards
  let y = headerHeight + bodyTopPad;

  if (measuredCards.length === 0) {
    drawRoundedRect(ctx, PADDING_X, y, CONTENT_WIDTH, 120, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#E2E4EC';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#5C6170';
    ctx.font = '500 20px "Plus Jakarta Sans", -apple-system, sans-serif';
    ctx.fillText('No responses have been submitted for this question yet.', PADDING_X + 36, y + 48);
  } else {
    measuredCards.forEach((card, index) => {
      drawRoundedRect(ctx, PADDING_X, y, CONTENT_WIDTH, card.cardHeight, 14);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#E2E4EC';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const innerX = PADDING_X + CARD_PADDING_X;
      const innerY = y + CARD_PADDING_Y;

      // Numbered Index Badge (warm orange serif)
      const indexText = String(index + 1).padStart(2, '0');
      ctx.fillStyle = '#E87732';
      ctx.font = '700 24px "Cormorant Garamond", Georgia, serif';
      ctx.fillText(indexText, innerX, innerY + 1);

      const textStartX = innerX + 54;

      // Participant Name
      ctx.fillStyle = '#0B0332';
      ctx.font = '700 20px "Plus Jakarta Sans", -apple-system, sans-serif';
      ctx.fillText(card.entry.fullName, textStartX, innerY);

      // Submission Timestamp on right
      if (card.entry.submittedAt) {
        const tsText = formatLagosDateTime(card.entry.submittedAt);
        ctx.fillStyle = '#5C6170';
        ctx.font = '400 14px "Plus Jakarta Sans", -apple-system, sans-serif';
        const tsWidth = ctx.measureText(tsText).width;
        ctx.fillText(tsText, PADDING_X + CONTENT_WIDTH - CARD_PADDING_X - tsWidth, innerY + 4);
      }

      let responseY = innerY + 34;
      if (includePhoneNumbers) {
        ctx.fillStyle = '#5C6170';
        ctx.font = '400 15px "IBM Plex Mono", monospace';
        ctx.fillText(formatPhoneDisplay(card.entry.phoneNumber), textStartX, innerY + 28);
        responseY = innerY + 56;
      }

      // Subtle hairline above response text
      ctx.fillStyle = '#F1F2F6';
      ctx.fillRect(textStartX, responseY, RESPONSE_TEXT_WIDTH, 1);

      // Response Text
      ctx.fillStyle = '#1D2233';
      ctx.font = '500 22px "Plus Jakarta Sans", -apple-system, sans-serif';
      let lineY = responseY + 12;
      for (const line of card.responseLines) {
        ctx.fillText(line, textStartX, lineY);
        lineY += 32;
      }

      y += card.cardHeight + CARD_GAP;
    });
  }

  // Footer
  const footerY = totalHeight - footerHeight;
  ctx.fillStyle = '#E2E4EC';
  ctx.fillRect(PADDING_X, footerY, CONTENT_WIDTH, 1);

  ctx.fillStyle = '#5C6170';
  ctx.font = '500 15px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(`${platformName}  ·  Receive. Record. Wait.`, PADDING_X, footerY + 36);

  const generatedLabel = `Prepared ${formatLagosDateTime(new Date().toISOString())}`;
  const genWidth = ctx.measureText(generatedLabel).width;
  ctx.fillText(generatedLabel, LOGICAL_WIDTH - PADDING_X - genWidth, footerY + 36);

  return canvas.toDataURL('image/png');
}

export function triggerImageDownload(dataUrl: string, filenameSlug: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${filenameSlug || 'sealed-responses'}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
