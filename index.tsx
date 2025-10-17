/* tslint:disable */
/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import {
  GoogleGenAI,
  GeneratedImage,
  Modality,
  Type,
} from '@google/genai';
import JSZip from 'jszip';

// --- Sound Effects Manager ---
const SoundManager = (() => {
  let audioContext: AudioContext | null = null;

  // Initialize AudioContext on first user interaction to comply with autoplay policies
  const init = () => {
    if (!audioContext) {
      try {
        audioContext = new (window.AudioContext ||
          (window as any).webkitAudioContext)();
        const unlockAudio = () => {
          if (audioContext && audioContext.state === 'suspended') {
            audioContext.resume();
          }
          window.removeEventListener('click', unlockAudio);
        };
        window.addEventListener('click', unlockAudio, {once: true});
      } catch (e) {
        console.error('Web Audio API is not supported in this browser');
      }
    }
  };

  const play = (
    type:
      | 'click'
      | 'generateSuccess'
      | 'error'
      | 'modalOpen'
      | 'modalClose'
      | 'selectOn'
      | 'selectOff',
  ) => {
    if (!audioContext || audioContext.state !== 'running') return;

    const now = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();
    gainNode.connect(audioContext.destination);
    oscillator.connect(gainNode);

    // Default very short attack/release to prevent clicking
    gainNode.gain.setValueAtTime(0, now);
    gainNode.gain.linearRampToValueAtTime(0.001, now + 0.005);

    switch (type) {
      case 'click':
        gainNode.gain.setValueAtTime(0.3, now);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
        oscillator.type = 'triangle';
        oscillator.frequency.setValueAtTime(900, now);
        break;

      case 'generateSuccess':
        gainNode.gain.setValueAtTime(0.25, now);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(600, now);
        oscillator.frequency.exponentialRampToValueAtTime(1200, now + 0.1);
        break;

      case 'error':
        gainNode.gain.setValueAtTime(0.3, now);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
        oscillator.type = 'sawtooth';
        oscillator.frequency.setValueAtTime(200, now);
        oscillator.frequency.exponentialRampToValueAtTime(100, now + 0.2);
        break;

      case 'modalOpen':
        gainNode.gain.setValueAtTime(0.0001, now);
        gainNode.gain.exponentialRampToValueAtTime(0.2, now + 0.05);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(400, now);
        oscillator.frequency.exponentialRampToValueAtTime(800, now + 0.2);
        break;

      case 'modalClose':
        gainNode.gain.setValueAtTime(0.0001, now);
        gainNode.gain.exponentialRampToValueAtTime(0.2, now + 0.05);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(800, now);
        oscillator.frequency.exponentialRampToValueAtTime(400, now + 0.2);
        break;

      case 'selectOn':
        gainNode.gain.setValueAtTime(0.3, now);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(700, now);
        break;

      case 'selectOff':
        gainNode.gain.setValueAtTime(0.3, now);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(500, now);
        break;
    }

    oscillator.start(now);
    oscillator.stop(now + 0.5); // Safety stop
  };

  return {init, play};
})();

// --- Type Definitions ---
interface ImageHistoryItem {
  id: string;
  base64: string;
  mimeType: string;
  prompt: string;
}

interface UserSettings {
  theme: 'light' | 'dark';
  accentColor: string;
  font: string;
  fontSize: number;
}

// Fix: Define and use AIStudio interface for window.aistudio to resolve type conflict.
declare global {
  interface AIStudio {
    openSelectKey: () => Promise<void>;
  }
  interface Window {
    aistudio?: AIStudio;
  }
}

async function openApiKeyDialog() {
  if (window.aistudio?.openSelectKey) {
    await window.aistudio.openSelectKey();
  } else {
    showStatusError(
      'API key selection is not available. Please configure the API_KEY environment variable.',
    );
  }
}

// --- API Functions ---
async function generateImage(
  prompt: string,
  apiKey: string,
  selectedAspectRatio: string,
  selectedQuality: string,
  selectedNumberOfImages: number,
): Promise<GeneratedImage[]> {
  const ai = new GoogleGenAI({apiKey});
  const response = await ai.models.generateImages({
    model: 'imagen-4.0-generate-001',
    prompt,
    config: {
      aspectRatio: selectedAspectRatio,
      quality: selectedQuality,
      numberOfImages: selectedNumberOfImages,
    },
  });
  const images = response.generatedImages;
  if (images === undefined || images.length === 0) {
    throw new Error(
      'No images were generated. The prompt may have been blocked.',
    );
  }
  return images;
}

async function upscaleImage(
  apiKey: string,
  base64Data: string,
  mimeType: string,
  targetResolution: '4K' | '8K',
): Promise<{base64: string; mimeType: string}> {
  const ai = new GoogleGenAI({apiKey});
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash-image',
    contents: {
      parts: [
        {
          inlineData: {
            data: base64Data,
            mimeType: mimeType,
          },
        },
        {
          text: `Upscale this image to ${targetResolution} resolution, enhancing details without adding new elements.`,
        },
      ],
    },
    config: {
      responseModalities: [Modality.IMAGE],
    },
  });

  for (const part of response.candidates[0].content.parts) {
    if (part.inlineData) {
      return {
        base64: part.inlineData.data,
        mimeType: part.inlineData.mimeType,
      };
    }
  }
  throw new Error('Upscaled image data not found in API response.');
}

async function suggestPrompts(
  apiKey: string,
  currentPrompt: string,
): Promise<string[]> {
  const ai = new GoogleGenAI({apiKey});
  const systemInstruction = `You are a creative assistant for an image generation model. Based on the user's input, suggest 3 diverse and imaginative alternative prompts. Return the response as a JSON array of strings. For example: ["prompt 1", "prompt 2", "prompt 3"]. If the input is empty, provide 3 varied, interesting prompts.`;
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: `User prompt: "${currentPrompt}"`,
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.STRING,
        },
      },
    },
  });

  try {
    const suggestions = JSON.parse(response.text);
    if (
      Array.isArray(suggestions) &&
      suggestions.every((s) => typeof s === 'string')
    ) {
      return suggestions;
    }
  } catch (e) {
    console.error('Failed to parse prompt suggestions:', e);
  }
  return []; // Return empty array on failure
}

// --- Helper Functions ---
function showTemporaryMessage(element: HTMLElement, message: string) {
  const originalText = element.innerHTML;
  element.innerHTML = message;
  (element as HTMLButtonElement).disabled = true;
  setTimeout(() => {
    element.innerHTML = originalText;
    (element as HTMLButtonElement).disabled = false;
  }, 2000);
}

function convertAndDownload(
  dataUrl: string,
  format: string,
  filename: string,
) {
  const supportedFormats = ['jpeg', 'png', 'webp'];
  if (!supportedFormats.includes(format)) {
    console.error(`Unsupported format for download: ${format}`);
    return;
  }

  const triggerDownload = (url: string, name: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
    }, 100);
  };

  const sourceMimeType = dataUrl.substring(
    dataUrl.indexOf(':') + 1,
    dataUrl.indexOf(';'),
  );
  if (`image/${format}` === sourceMimeType) {
    triggerDownload(dataUrl, filename);
    return;
  }

  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      showStatusError('Error: Could not convert image.');
      return;
    }
    ctx.drawImage(img, 0, 0);
    const mimeType = `image/${format}`;
    const newUrl = canvas.toDataURL(mimeType, 1.0);
    triggerDownload(newUrl, filename);
  };
  img.onerror = () => {
    showStatusError('Error: Could not load image for conversion.');
  };
  img.src = dataUrl;
}

async function copyImageToClipboard(imageUrl: string, buttonEl: HTMLElement) {
  try {
    const response = await fetch(imageUrl);
    const blob = await response.blob();
    await navigator.clipboard.write([new ClipboardItem({[blob.type]: blob})]);
    showTemporaryMessage(buttonEl, 'Copied!');
  } catch (err) {
    showTemporaryMessage(buttonEl, 'Copy failed');
  }
}

async function copyTextToClipboard(text: string, buttonEl: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text);
    showTemporaryMessage(buttonEl, 'Copied!');
  } catch (err) {
    showTemporaryMessage(buttonEl, 'Copy failed');
  }
}

// --- DOM Element Selection ---
const promptEl = document.querySelector('#prompt-input') as HTMLTextAreaElement;
const generateButton = document.querySelector(
  '#generate-button',
) as HTMLButtonElement;
const suggestButton = document.querySelector(
  '#suggest-button',
) as HTMLButtonElement;
const promptSuggestionsContainer = document.querySelector(
  '#prompt-suggestions-container',
) as HTMLDivElement;
const outputContainer = document.querySelector(
  '#output-container',
) as HTMLDivElement;
const historyContainer = document.querySelector(
  '#history-container',
) as HTMLDivElement;
const aspectRatioGroup = document.querySelector(
  '#aspect-ratio-group',
) as HTMLDivElement;
const qualityGroup = document.querySelector('#quality-group') as HTMLDivElement;
const numberOfImagesGroup = document.querySelector(
  '#number-of-images-group',
) as HTMLDivElement;
const statusEl = document.querySelector('#status') as HTMLDivElement;

// History & Batch Selection
const historySelectButton = document.querySelector(
  '#history-select-button',
) as HTMLButtonElement;
const batchActionBar = document.querySelector(
  '#batch-action-bar',
) as HTMLDivElement;
const selectionCountEl = document.querySelector(
  '#selection-count',
) as HTMLSpanElement;
const selectionDoneButton = document.querySelector(
  '#selection-done-button',
) as HTMLButtonElement;

// Modals
const zoomModal = document.querySelector('#zoom-modal') as HTMLDivElement;
const zoomModalImage = document.querySelector(
  '#zoom-modal-image',
) as HTMLImageElement;
const zoomModalPrompt = document.querySelector(
  '#zoom-modal-prompt',
) as HTMLParagraphElement;
const zoomModalClose = document.querySelector(
  '#zoom-modal-close',
) as HTMLButtonElement;
const upscaleModal = document.querySelector('#upscale-modal') as HTMLDivElement;
const upscaleModalImage = document.querySelector(
  '#upscale-modal-image',
) as HTMLImageElement;
const upscaleModalActions = document.querySelector(
  '#upscale-modal-actions',
) as HTMLDivElement;
const upscaleModalClose = document.querySelector(
  '#upscale-modal-close',
) as HTMLButtonElement;

// Settings
const settingsButton = document.querySelector(
  '#settings-button',
) as HTMLButtonElement;
const settingsModal = document.querySelector('#settings-modal') as HTMLDivElement;
const settingsModalClose = document.querySelector(
  '#settings-modal-close',
) as HTMLButtonElement;
const themeToggle = document.querySelector(
  '#theme-toggle-switch',
) as HTMLInputElement;
const colorPicker = document.querySelector('#color-picker') as HTMLDivElement;
const fontSelector = document.querySelector(
  '#font-selector',
) as HTMLSelectElement;
const fontSizeSlider = document.querySelector(
  '#font-size-slider',
) as HTMLInputElement;
const fontSizeValue = document.querySelector(
  '#font-size-value',
) as HTMLSpanElement;

// --- State Variables ---
let prompt = '';
let aspectRatio = '1:1';
let quality = 'standard';
let numberOfImages = '1';
const imageHistory: ImageHistoryItem[] = [];
let isSelectionModeActive = false;
const selectedHistoryIds = new Set<string>();

// --- Settings Logic ---
const defaultSettings: UserSettings = {
  theme: 'dark',
  accentColor: '#3b82f6',
  font: "'Inter', sans-serif",
  fontSize: 16,
};

let currentSettings: UserSettings = {...defaultSettings};

function applySettings(settings: UserSettings) {
  document.documentElement.setAttribute('data-theme', settings.theme);
  document.documentElement.style.setProperty(
    '--color-accent',
    settings.accentColor,
  );
  document.documentElement.style.setProperty('--font-body', settings.font);
  document.documentElement.style.setProperty(
    '--font-size-base',
    `${settings.fontSize}px`,
  );

  // Update controls in settings modal
  themeToggle.checked = settings.theme === 'dark';
  fontSelector.value = settings.font;
  fontSizeSlider.value = String(settings.fontSize);
  fontSizeValue.textContent = `${settings.fontSize}px`;

  document.querySelectorAll('.color-swatch').forEach((swatch) => {
    swatch.classList.toggle(
      'selected',
      (swatch as HTMLElement).dataset.color === settings.accentColor,
    );
  });
}

function saveSettings(settings: UserSettings) {
  localStorage.setItem('userSettings', JSON.stringify(settings));
}

function loadAndApplySettings() {
  const savedSettings = localStorage.getItem('userSettings');
  if (savedSettings) {
    try {
      currentSettings = {...defaultSettings, ...JSON.parse(savedSettings)};
    } catch (e) {
      console.error('Could not parse user settings', e);
      currentSettings = {...defaultSettings};
    }
  }
  applySettings(currentSettings);
}

// --- Event Listeners ---
promptEl.addEventListener('input', () => {
  prompt = promptEl.value;
});

aspectRatioGroup.addEventListener('change', (e) => {
  const target = e.target as HTMLInputElement;
  if (target.name === 'aspect-ratio') aspectRatio = target.value;
});

qualityGroup.addEventListener('change', (e) => {
  const target = e.target as HTMLInputElement;
  if (target.name === 'quality') quality = target.value;
});

numberOfImagesGroup.addEventListener('change', (e) => {
  const target = e.target as HTMLInputElement;
  if (target.name === 'number-of-images') numberOfImages = target.value;
});

generateButton.addEventListener('click', () => {
  if (!prompt.trim()) {
    showStatusError('Please enter a prompt to generate an image.');
    return;
  }
  generate();
});

suggestButton.addEventListener('click', async () => {
  const apiKey = process.env.API_KEY;
  if (!apiKey) {
    showStatusError('API key is not configured.');
    await openApiKeyDialog();
    return;
  }

  suggestButton.disabled = true;
  suggestButton.innerText = 'Suggesting...';
  try {
    const suggestions = await suggestPrompts(apiKey, prompt);
    renderSuggestions(suggestions);
  } catch (e) {
    console.error(e);
    showStatusError('Could not fetch suggestions.');
  } finally {
    suggestButton.disabled = false;
    suggestButton.innerText = 'Suggest Prompts';
  }
});

// --- UI Rendering ---
function renderSuggestions(suggestions: string[]) {
  promptSuggestionsContainer.innerHTML = '';
  if (suggestions.length === 0) return;

  suggestions.forEach((suggestion) => {
    const button = document.createElement('button');
    button.className = 'suggestion-button';
    button.innerText = suggestion;
    button.onclick = () => {
      promptEl.value = suggestion;
      prompt = suggestion;
      promptSuggestionsContainer.innerHTML = '';
    };
    promptSuggestionsContainer.appendChild(button);
  });
}

function renderHistory() {
  historyContainer.innerHTML = '';
  if (imageHistory.length === 0) {
    historyContainer.innerHTML = `<p class="col-span-full text-center app-text-muted">Image history will be shown here.</p>`;
    historySelectButton.classList.add('hidden');
    return;
  }
  historySelectButton.classList.remove('hidden');

  // Newest first
  [...imageHistory].reverse().forEach((item) => {
    const historyItem = document.createElement('div');
    historyItem.className = 'history-item';
    historyItem.dataset.id = item.id;

    if (isSelectionModeActive) {
      historyItem.classList.add('selection-mode');
      if (selectedHistoryIds.has(item.id)) {
        historyItem.classList.add('is-selected');
      }
      historyItem.innerHTML = `
        <img src="data:${item.mimeType};base64,${item.base64}" alt="${
        item.prompt
      }">
        <div class="selection-overlay"></div>
        <div class="selection-checkmark">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
        </div>
      `;
      historyItem.addEventListener('click', () => handleHistoryItemSelect(item));
    } else {
      historyItem.innerHTML = `<img src="data:${item.mimeType};base64,${item.base64}" alt="${item.prompt}">`;
      historyItem.addEventListener('click', () =>
        openZoomModal(`data:${item.mimeType};base64,${item.base64}`, item.prompt),
      );
    }

    historyContainer.appendChild(historyItem);
  });
}

// --- Main Functions ---
function showStatusError(message: string) {
  SoundManager.play('error');
  statusEl.innerHTML = `<span style="color: #ef4444;">${message}</span>`;
}

function setControlsDisabled(disabled: boolean) {
  generateButton.disabled = disabled;
  suggestButton.disabled = disabled;
  promptEl.disabled = disabled;
}

function createImageCard(item: ImageHistoryItem): HTMLDivElement {
  const {base64, mimeType, prompt, id} = item;
  const imageUrl = `data:${mimeType};base64,${base64}`;

  const imageWrapper = document.createElement('div');
  imageWrapper.className =
    'relative group rounded-lg overflow-hidden image-wrapper cursor-pointer';
  imageWrapper.dataset.id = id;
  imageWrapper.dataset.base64 = base64;
  imageWrapper.dataset.mimeType = mimeType;

  const img = document.createElement('img');
  img.src = imageUrl;
  img.alt = prompt;
  img.className = 'w-full h-full object-cover';
  img.addEventListener('click', () => openZoomModal(imageUrl, prompt));

  const exportButton = document.createElement('button');
  exportButton.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="mr-2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>Export`;
  exportButton.className =
    'absolute bottom-2 right-2 bg-gray-700 hover:bg-blue-600 text-white font-bold py-2 px-3 text-sm rounded-lg transition-all duration-300 opacity-0 group-hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-blue-400 flex items-center';
  exportButton.setAttribute('aria-haspopup', 'true');
  exportButton.setAttribute('aria-expanded', 'false');

  const popoverMenu = document.createElement('div');
  popoverMenu.className =
    'absolute bottom-12 right-2 bg-[#353739] border border-gray-600 rounded-md shadow-lg p-1 text-sm text-white w-40 z-10 hidden';
  popoverMenu.setAttribute('role', 'menu');
  popoverMenu.innerHTML = `
    <button role="menuitem" class="w-full text-left px-3 py-1.5 rounded hover:bg-blue-600" data-format="jpeg">Download JPEG</button>
    <button role="menuitem" class="w-full text-left px-3 py-1.5 rounded hover:bg-blue-600" data-format="png">Download PNG</button>
    <button role="menuitem" class="w-full text-left px-3 py-1.5 rounded hover:bg-blue-600" data-format="webp">Download WebP</button>
    <div class="border-t border-gray-600 my-1 mx-1"></div>
    <button role="menuitem" class="w-full text-left px-3 py-1.5 rounded hover:bg-blue-600" data-action="copy-image">Copy Image</button>
    <button role="menuitem" class="w-full text-left px-3 py-1.5 rounded hover:bg-blue-600" data-action="copy-base64">Copy Base64</button>
    <div class="border-t border-gray-600 my-1 mx-1"></div>
    <button role="menuitem" class="w-full text-left px-3 py-1.5 rounded hover:bg-blue-600" data-action="upscale-4k">Upscale to 4K</button>
    <button role="menuitem" class="w-full text-left px-3 py-1.5 rounded hover:bg-blue-600" data-action="upscale-8k">Upscale to 8K</button>
  `;

  imageWrapper.append(img, exportButton, popoverMenu);

  exportButton.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('[role="menu"]').forEach((menu) => {
      if (menu !== popoverMenu) (menu as HTMLElement).classList.add('hidden');
    });
    const isHidden = popoverMenu.classList.toggle('hidden');
    exportButton.setAttribute('aria-expanded', String(!isHidden));
  });

  popoverMenu.addEventListener('click', async (e) => {
    e.stopPropagation();
    const target = e.target as HTMLButtonElement;
    if (target.tagName !== 'BUTTON') return;

    const wrapper = target.closest('.image-wrapper') as HTMLDivElement;
    const currentBase64 = wrapper.dataset.base64!;
    const currentMimeType = wrapper.dataset.mimeType!;
    const currentImageUrl = `data:${currentMimeType};base64,${currentBase64}`;
    const format = target.dataset.format;
    const action = target.dataset.action;

    if (format) {
      convertAndDownload(currentImageUrl, format, `generated-image.${format}`);
    } else if (action === 'copy-image') {
      await copyImageToClipboard(currentImageUrl, target);
    } else if (action === 'copy-base64') {
      await copyTextToClipboard(currentBase64, target);
    } else if (action === 'upscale-4k' || action === 'upscale-8k') {
      const resolution = action === 'upscale-4k' ? '4K' : '8K';
      const originalText = target.innerText;
      target.innerText = 'Upscaling...';
      target.disabled = true;
      statusEl.innerText = `Upscaling image to ${resolution}...`;

      try {
        const upscaled = await upscaleImage(
          process.env.API_KEY!,
          currentBase64,
          currentMimeType,
          resolution,
        );
        openUpscaleModal(upscaled.base64, upscaled.mimeType, prompt);
        statusEl.innerText = `Image successfully upscaled to ${resolution}.`;
      } catch (err) {
        showStatusError(`Error: Upscaling to ${resolution} failed.`);
      } finally {
        target.innerText = originalText;
        target.disabled = false;
      }
    }
    popoverMenu.classList.add('hidden');
    exportButton.setAttribute('aria-expanded', 'false');
  });
  return imageWrapper;
}

async function generate() {
  const apiKey = process.env.API_KEY;
  if (!apiKey) {
    showStatusError('API key is not configured.');
    await openApiKeyDialog();
    return;
  }

  statusEl.innerText = 'Generating image...';
  outputContainer.innerHTML =
    '<div class="w-full h-full flex items-center justify-center"><div class="animate-spin rounded-full h-12 w-12 border-b-2 border-white"></div></div>';
  setControlsDisabled(true);

  try {
    const images = await generateImage(
      prompt,
      apiKey,
      aspectRatio,
      quality,
      parseInt(numberOfImages, 10),
    );
    const gridCols = images.length > 1 ? 'grid-cols-2' : 'grid-cols-1';
    outputContainer.className = `w-full grid ${gridCols} gap-4`;
    outputContainer.innerHTML = '';

    for (const generatedImage of images) {
      const item: ImageHistoryItem = {
        id: `img-${Date.now()}-${Math.random()}`,
        base64: generatedImage.image.imageBytes,
        mimeType: generatedImage.image.mimeType || 'image/jpeg',
        prompt: prompt,
      };
      imageHistory.push(item);
      const card = createImageCard(item);
      outputContainer.appendChild(card);
    }
    renderHistory();
    SoundManager.play('generateSuccess');
    statusEl.innerText = 'Image(s) generated successfully.';
  } catch (e) {
    const errorMessage =
      e instanceof Error ? e.message : 'An unknown error occurred.';
    let userFriendlyMessage = `Error: ${errorMessage}`;
    let shouldOpenDialog = false;

    if (typeof errorMessage === 'string') {
      if (errorMessage.includes('API key not valid')) {
        userFriendlyMessage =
          'Invalid API key. Please check your key and try again.';
        shouldOpenDialog = true;
      } else if (errorMessage.includes('prompt may have been blocked')) {
        userFriendlyMessage =
          'The prompt was blocked. Please modify it and try again.';
      }
    }
    showStatusError(userFriendlyMessage);
    outputContainer.innerHTML = `<p class="app-text-primary">${userFriendlyMessage}</p>`;
    if (shouldOpenDialog) await openApiKeyDialog();
  } finally {
    setControlsDisabled(false);
  }
}

// --- Modal Logic ---
function openZoomModal(imageUrl: string, imagePrompt: string) {
  zoomModalImage.src = imageUrl;
  zoomModalPrompt.innerText = imagePrompt;
  zoomModal.classList.remove('hidden');
  SoundManager.play('modalOpen');
}

function closeZoomModal() {
  zoomModal.classList.add('hidden');
  zoomModalImage.src = '';
  SoundManager.play('modalClose');
}

function openUpscaleModal(base64: string, mimeType: string, prompt: string) {
  const imageUrl = `data:${mimeType};base64,${base64}`;
  upscaleModalImage.src = imageUrl;

  upscaleModalActions.innerHTML = `
        <button class="primary-button !w-auto px-4" data-format="jpeg">Download JPEG</button>
        <button class="primary-button !w-auto px-4" data-format="png">Download PNG</button>
        <button class="secondary-button !w-auto px-4" data-action="copy-image">Copy Image</button>
    `;

  upscaleModalActions.querySelectorAll('button').forEach((button) => {
    button.addEventListener('click', async (e) => {
      const target = e.currentTarget as HTMLButtonElement;
      const format = target.dataset.format;
      const action = target.dataset.action;
      if (format) {
        convertAndDownload(imageUrl, format, `upscaled-image.${format}`);
      } else if (action === 'copy-image') {
        await copyImageToClipboard(imageUrl, target);
      }
    });
  });

  upscaleModal.classList.remove('hidden');
  SoundManager.play('modalOpen');
}

function closeUpscaleModal() {
  upscaleModal.classList.add('hidden');
  upscaleModalImage.src = '';
  upscaleModalActions.innerHTML = '';
  SoundManager.play('modalClose');
}

function openSettingsModal() {
  settingsModal.classList.remove('hidden');
  SoundManager.play('modalOpen');
}

function closeSettingsModal() {
  settingsModal.classList.add('hidden');
  SoundManager.play('modalClose');
}

// --- Batch Export Logic ---
function toggleSelectionMode() {
  isSelectionModeActive = !isSelectionModeActive;
  SoundManager.play(isSelectionModeActive ? 'selectOn' : 'modalClose');
  historySelectButton.textContent = isSelectionModeActive ? 'Cancel' : 'Select';
  if (!isSelectionModeActive) {
    selectedHistoryIds.clear();
    updateBatchActionBar();
  }
  renderHistory();
}

function handleHistoryItemSelect(item: ImageHistoryItem) {
  if (selectedHistoryIds.has(item.id)) {
    selectedHistoryIds.delete(item.id);
    SoundManager.play('selectOff');
  } else {
    selectedHistoryIds.add(item.id);
    SoundManager.play('selectOn');
  }
  const historyItemEl = historyContainer.querySelector(
    `[data-id="${item.id}"]`,
  );
  historyItemEl?.classList.toggle(
    'is-selected',
    selectedHistoryIds.has(item.id),
  );
  updateBatchActionBar();
}

function updateBatchActionBar() {
  const count = selectedHistoryIds.size;
  if (count > 0) {
    selectionCountEl.textContent = `${count} image${
      count > 1 ? 's' : ''
    } selected`;
    batchActionBar.classList.add('active');
  } else {
    batchActionBar.classList.remove('active');
  }
}

async function batchExportImagesAsZip(format: 'jpeg' | 'png' | 'webp') {
  if (selectedHistoryIds.size === 0) return;

  statusEl.innerText = `Zipping ${selectedHistoryIds.size} images...`;
  const zip = new JSZip();
  const selectedItems = imageHistory.filter((item) =>
    selectedHistoryIds.has(item.id),
  );

  for (let i = 0; i < selectedItems.length; i++) {
    const item = selectedItems[i];
    const base64Data = item.base64;
    zip.file(`image_${i + 1}.${format}`, base64Data, {base64: true});
  }

  try {
    const content = await zip.generateAsync({type: 'blob'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(content);
    link.download = `imagen-studio-export.zip`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);
    statusEl.innerText = 'Export complete.';
  } catch (e) {
    showStatusError('Error creating ZIP file.');
  } finally {
    toggleSelectionMode();
  }
}

// --- Global & Settings Event Listeners ---
document.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (!target.closest('.image-wrapper')) {
    document.querySelectorAll('[role="menu"]').forEach((menu) => {
      (menu as HTMLElement).classList.add('hidden');
    });
  }
});

// Generic click sound listener
document.body.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  // Play sound for buttons and interactive labels, but not for history items
  // which have their own sounds, or the main content of a modal.
  if (
    target.closest(
      'button, .radio-label, .color-swatch, .suggestion-button, .theme-toggle-label, #font-selector',
    ) &&
    !target.closest('.history-item') &&
    !target.closest('.modal-content-wrapper')
  ) {
    SoundManager.play('click');
  }
});

zoomModalClose.addEventListener('click', closeZoomModal);
zoomModal.addEventListener('click', (e) => {
  if (e.target === zoomModal) closeZoomModal();
});
upscaleModalClose.addEventListener('click', closeUpscaleModal);
upscaleModal.addEventListener('click', (e) => {
  if (e.target === upscaleModal) closeUpscaleModal();
});
settingsButton.addEventListener('click', openSettingsModal);
settingsModalClose.addEventListener('click', closeSettingsModal);
settingsModal.addEventListener('click', (e) => {
  if (e.target === settingsModal) closeSettingsModal();
});

themeToggle.addEventListener('change', () => {
  currentSettings.theme = themeToggle.checked ? 'dark' : 'light';
  applySettings(currentSettings);
  saveSettings(currentSettings);
});

colorPicker.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (target.classList.contains('color-swatch')) {
    const color = target.dataset.color;
    if (color) {
      currentSettings.accentColor = color;
      applySettings(currentSettings);
      saveSettings(currentSettings);
    }
  }
});

fontSelector.addEventListener('change', () => {
  currentSettings.font = fontSelector.value;
  applySettings(currentSettings);
  saveSettings(currentSettings);
});

fontSizeSlider.addEventListener('input', () => {
  const newSize = parseInt(fontSizeSlider.value, 10);
  currentSettings.fontSize = newSize;
  applySettings(currentSettings);
  saveSettings(currentSettings);
});

historySelectButton.addEventListener('click', toggleSelectionMode);
selectionDoneButton.addEventListener('click', toggleSelectionMode);
batchActionBar.addEventListener('click', (e) => {
  const target = e.target as HTMLButtonElement;
  const format = target.dataset.format as 'jpeg' | 'png' | 'webp' | undefined;
  if (format) {
    batchExportImagesAsZip(format);
  }
});

// Initial Render & Setup
SoundManager.init();
loadAndApplySettings();
renderHistory();