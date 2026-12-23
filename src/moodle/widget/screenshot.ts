import type {
  CaptureTabMessage,
  CaptureTabResponse,
  ExtractedImage,
} from '../../shared/types';
import { sendWithTimeout } from './messaging';

const MAX_SCREENSHOT_WIDTH = 1400;

function waitAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('Не удалось декодировать скриншот вкладки.'));
    img.src = dataUrl;
  });
}

/**
 * Captures the visible question block via `CAPTURE_TAB`, temporarily hiding
 * extension widget hosts and always restoring both host visibility and the
 * user's scroll position on every exit path.
 */
export async function captureQuestionScreenshot(
  queEl: HTMLElement,
  hostsToHide: Iterable<HTMLElement>,
  scroll = true,
): Promise<ExtractedImage> {
  const captureTarget =
    (queEl.querySelector('.formulation') as HTMLElement | null) ?? queEl;

  // captureVisibleTab снимает только видимую область вкладки, поэтому блок
  // должен быть в кадре. В ручном режиме скроллим всегда; в автозапросе
  // (scroll=false) — только если блок не целиком во вьюпорте, а позицию
  // пользователя восстанавливаем после захвата.
  const savedScrollX = window.scrollX;
  const savedScrollY = window.scrollY;
  let scrolled = false;

  // Внешний finally возвращает скролл на любом пути выхода (успех или
  // исключение: таймаут фонового сервиса, ошибка декодирования, нет canvas).
  try {
    if (scroll) {
      captureTarget.scrollIntoView({ behavior: 'instant', block: 'nearest' });
      scrolled = true;
    } else {
      const r = captureTarget.getBoundingClientRect();
      const inView =
        r.top >= 0 &&
        r.bottom <= window.innerHeight &&
        r.left >= 0 &&
        r.right <= window.innerWidth;
      if (!inView) {
        captureTarget.scrollIntoView({ behavior: 'instant', block: 'nearest' });
        scrolled = true;
      }
    }

    const prevVisibilities = Array.from(new Set(hostsToHide)).map((el) => ({
      el,
      visibility: el.style.visibility,
    }));

    let response: CaptureTabResponse | undefined;
    try {
      for (const { el } of prevVisibilities) {
        el.style.visibility = 'hidden';
      }

      // Wait two frames so the browser repaints without our widgets visible
      await waitAnimationFrame();
      await waitAnimationFrame();

      const msg: CaptureTabMessage = { type: 'CAPTURE_TAB' };
      response = await sendWithTimeout<CaptureTabResponse | undefined>(msg);
    } finally {
      for (const { el, visibility } of prevVisibilities) {
        el.style.visibility = visibility;
      }
    }

    if (!response || !response.ok) {
      throw new Error(
        response?.error ?? 'Не удалось захватить скриншот вкладки.',
      );
    }

    const rect = captureTarget.getBoundingClientRect();
    const fullImg = await loadImageFromDataUrl(response.dataUrl);
    const scaleX = fullImg.naturalWidth / Math.max(1, window.innerWidth);
    const scaleY = fullImg.naturalHeight / Math.max(1, window.innerHeight);

    const sx = Math.max(0, Math.floor(rect.left * scaleX));
    const sy = Math.max(0, Math.floor(rect.top * scaleY));
    const sw = Math.min(
      fullImg.naturalWidth - sx,
      Math.max(1, Math.ceil(rect.width * scaleX)),
    );
    const sh = Math.min(
      fullImg.naturalHeight - sy,
      Math.max(1, Math.ceil(rect.height * scaleY)),
    );

    const outScale = sw > MAX_SCREENSHOT_WIDTH ? MAX_SCREENSHOT_WIDTH / sw : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sw * outScale));
    canvas.height = Math.max(1, Math.round(sh * outScale));

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D контекст недоступен.');
    }
    ctx.drawImage(fullImg, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

    const croppedDataUrl = canvas.toDataURL('image/png');
    const base64 = croppedDataUrl.replace(/^data:image\/png;base64,/, '');

    return {
      url: 'screenshot://question',
      alt: 'Скриншот блока вопроса',
      mimeType: 'image/png',
      base64,
    };
  } finally {
    // Возвращаем пользователю его позицию, если скроллили ради захвата.
    if (scrolled) {
      window.scrollTo({
        left: savedScrollX,
        top: savedScrollY,
        behavior: 'instant',
      });
    }
  }
}
