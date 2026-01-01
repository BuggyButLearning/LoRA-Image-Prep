import React, { useState, useRef, useEffect, useCallback } from 'react';

// ============================================================================
// TYPES & CONSTANTS
// ============================================================================

const TARGET_SIZES = {
  square: { width: 1024, height: 1024 },
  portrait: { width: 768, height: 1024 },
  landscape: { width: 1024, height: 768 },
};

const STATUS_COLORS = {
  pending: '#6b7280',
  analyzing: '#3b82f6',
  success: '#10b981',
  review: '#f59e0b',
  failed: '#ef4444',
};

const THEME = {
  bg: '#1a1a1a',
  bgDarker: '#141414',
  bgLighter: '#242424',
  sidebar: '#1e1e1e',
  border: '#333333',
  borderLight: '#404040',
  text: '#e5e5e5',
  textMuted: '#9ca3af',
  textDim: '#6b7280',
  accent: '#10b981',
  accentHover: '#059669',
  danger: '#ef4444',
  warning: '#f59e0b',
};

const DEFAULT_MODELS = {
  claude: 'claude-opus-4-5-20251101',
  openai: 'gpt-4.1',
  gemini: 'gemini-2.5-flash',
};

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

const generateId = () => Math.random().toString(36).substring(2, 15);

const calculateTargetDimensions = (width, height) => {
  const ratio = width / height;
  if (ratio >= 0.9 && ratio <= 1.1) return { ...TARGET_SIZES.square, type: 'square' };
  if (ratio < 0.9) return { ...TARGET_SIZES.portrait, type: 'portrait' };
  return { ...TARGET_SIZES.landscape, type: 'landscape' };
};

const calculateDefaultCrop = (imgWidth, imgHeight, targetWidth, targetHeight) => {
  const imgRatio = imgWidth / imgHeight;
  const targetRatio = targetWidth / targetHeight;
  let cropWidth, cropHeight, cropX, cropY;
  
  if (imgRatio > targetRatio) {
    cropHeight = imgHeight;
    cropWidth = imgHeight * targetRatio;
    cropX = (imgWidth - cropWidth) / 2;
    cropY = 0;
  } else {
    cropWidth = imgWidth;
    cropHeight = imgWidth / targetRatio;
    cropX = 0;
    cropY = (imgHeight - cropHeight) / 2;
  }
  return { x: cropX, y: cropY, width: cropWidth, height: cropHeight };
};

const loadImageFromFile = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => resolve({ element: img, dataUrl: e.target.result, width: img.width, height: img.height });
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

const cropAndResizeImage = (imgElement, crop, targetWidth, targetHeight, format = 'png', quality = 0.95) => {
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(imgElement, crop.x, crop.y, crop.width, crop.height, 0, 0, targetWidth, targetHeight);
  return canvas.toDataURL(format === 'jpg' ? 'image/jpeg' : 'image/png', quality);
};

const dataURLtoBlob = (dataURL) => {
  const arr = dataURL.split(',');
  const mime = arr[0].match(/:(.*?);/)[1];
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) u8arr[n] = bstr.charCodeAt(n);
  return new Blob([u8arr], { type: mime });
};

// ============================================================================
// AI SERVICES
// ============================================================================

const createAIPrompt = (targetWidth, targetHeight, currentWidth, currentHeight) => `You are an image analysis AI specialized in identifying subjects for optimal cropping for AI training datasets.

Analyze this image and determine the best crop region. The goal is to preserve the most important visual elements.

Priority hierarchy (NEVER crop these if possible):
1. Human faces (highest priority)
2. Human bodies (high priority)
3. Animal faces/bodies
4. Primary objects of focus
5. Text/signage
6. Background elements (lowest priority - can be cropped)

Current image: ${currentWidth}x${currentHeight}
Target dimensions: ${targetWidth}x${targetHeight}

Return ONLY a JSON object (no markdown, no explanation outside JSON):
{
  "success": true,
  "confidence": 0.85,
  "subjects": [
    {
      "type": "face|person|animal|object|text|unknown",
      "importance": 10,
      "boundingBox": {"x": 100, "y": 50, "width": 200, "height": 250}
    }
  ],
  "recommendedCrop": {
    "x": 50,
    "y": 0,
    "width": 800,
    "height": 600
  },
  "reasoning": "Brief explanation of crop decision"
}

The crop coordinates must be in pixels relative to the original image dimensions. Ensure the crop maintains the aspect ratio of ${targetWidth}:${targetHeight}.`;

const callClaudeAPI = async (apiKey, model, imageDataUrl, prompt) => {
  const base64Data = imageDataUrl.split(',')[1];
  const mediaType = imageDataUrl.includes('image/png') ? 'image/png' : 'image/jpeg';
  
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: model,
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64Data } },
          { type: 'text', text: prompt },
        ],
      }],
    }),
  });
  
  if (!response.ok) throw new Error(`Claude API error: ${response.status}`);
  const data = await response.json();
  return data.content[0].text;
};

const callOpenAIAPI = async (apiKey, model, imageDataUrl, prompt) => {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model,
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: imageDataUrl } },
          { type: 'text', text: prompt },
        ],
      }],
    }),
  });
  
  if (!response.ok) throw new Error(`OpenAI API error: ${response.status}`);
  const data = await response.json();
  return data.choices[0].message.content;
};

const callGeminiAPI = async (apiKey, model, imageDataUrl, prompt) => {
  const base64Data = imageDataUrl.split(',')[1];
  const mediaType = imageDataUrl.includes('image/png') ? 'image/png' : 'image/jpeg';
  
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        parts: [
          { inline_data: { mime_type: mediaType, data: base64Data } },
          { text: prompt },
        ],
      }],
    }),
  });
  
  if (!response.ok) throw new Error(`Gemini API error: ${response.status}`);
  const data = await response.json();
  return data.candidates[0].content.parts[0].text;
};

const callOllamaAPI = async (endpoint, model, imageDataUrl, prompt) => {
  const base64Data = imageDataUrl.split(',')[1];
  
  const response = await fetch(`${endpoint}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt, images: [base64Data], stream: false }),
  });
  
  if (!response.ok) throw new Error(`Ollama API error: ${response.status}`);
  const data = await response.json();
  return data.response;
};

const fetchOllamaModels = async (endpoint) => {
  try {
    const response = await fetch(`${endpoint}/api/tags`);
    if (!response.ok) return [];
    const data = await response.json();
    return data.models || [];
  } catch (e) {
    return [];
  }
};

const simulateDemoAI = async (imgWidth, imgHeight, targetWidth, targetHeight) => {
  await new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 1000));
  
  const shouldFail = Math.random() < 0.1;
  if (shouldFail) {
    return {
      success: false,
      confidence: 0.3,
      subjects: [],
      recommendedCrop: calculateDefaultCrop(imgWidth, imgHeight, targetWidth, targetHeight),
      reasoning: 'Could not confidently identify main subject in image',
    };
  }
  
  const confidence = 0.7 + Math.random() * 0.25;
  const targetRatio = targetWidth / targetHeight;
  const imgRatio = imgWidth / imgHeight;
  let cropWidth, cropHeight, cropX, cropY;
  
  if (imgRatio > targetRatio) {
    cropHeight = imgHeight;
    cropWidth = cropHeight * targetRatio;
    cropX = (imgWidth - cropWidth) * (0.3 + Math.random() * 0.4);
    cropY = 0;
  } else {
    cropWidth = imgWidth;
    cropHeight = cropWidth / targetRatio;
    cropX = 0;
    cropY = (imgHeight - cropHeight) * (0.2 + Math.random() * 0.3);
  }
  
  const subjectTypes = ['person', 'face', 'object', 'animal'];
  const subjectType = subjectTypes[Math.floor(Math.random() * subjectTypes.length)];
  
  return {
    success: true,
    confidence,
    subjects: [{ type: subjectType, importance: subjectType === 'face' ? 10 : 8, boundingBox: { x: cropX + cropWidth * 0.2, y: cropY + cropHeight * 0.1, width: cropWidth * 0.6, height: cropHeight * 0.7 } }],
    recommendedCrop: { x: cropX, y: cropY, width: cropWidth, height: cropHeight },
    reasoning: confidence < 0.75 ? `Detected ${subjectType} but confidence is lower than optimal.` : `Detected ${subjectType} as main subject.`,
  };
};

const parseAIResponse = (response, imgWidth, imgHeight, targetWidth, targetHeight) => {
  try {
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed.recommendedCrop) {
        const crop = parsed.recommendedCrop;
        crop.x = Math.max(0, Math.min(crop.x, imgWidth - 10));
        crop.y = Math.max(0, Math.min(crop.y, imgHeight - 10));
        crop.width = Math.min(crop.width, imgWidth - crop.x);
        crop.height = Math.min(crop.height, imgHeight - crop.y);
      }
      return parsed;
    }
  } catch (e) {
    console.error('Failed to parse AI response:', e);
  }
  return {
    success: false,
    confidence: 0,
    subjects: [],
    recommendedCrop: calculateDefaultCrop(imgWidth, imgHeight, targetWidth, targetHeight),
    reasoning: 'Failed to parse AI response, using center crop',
  };
};

// ============================================================================
// ICONS
// ============================================================================

const GearIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3"></circle>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
  </svg>
);

const FolderIcon = () => (<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>);
const CheckIcon = () => (<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><polyline points="20 6 9 17 4 12"/></svg>);
const XIcon = () => (<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>);
const AlertIcon = () => (<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>);
const ChevronLeftIcon = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6"/></svg>);
const ChevronRightIcon = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6"/></svg>);
const DownloadIcon = () => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>);
const PlayIcon = () => (<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>);
const LoaderIcon = ({ size = 20 }) => (<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ animation: 'spin 1s linear infinite' }}><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>);
const TrashIcon = () => (<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>);
const UploadIcon = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>);
const CheckSquareIcon = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>);
const PlusIcon = () => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>);
const RefreshIcon = () => (<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>);

// ============================================================================
// STYLES
// ============================================================================

const styles = {
  app: { display: 'flex', height: '100vh', backgroundColor: THEME.bg, color: THEME.text, fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' },
  sidebar: { width: '220px', backgroundColor: THEME.sidebar, borderRight: `1px solid ${THEME.border}`, display: 'flex', flexDirection: 'column', flexShrink: 0 },
  sidebarHeader: { padding: '16px 20px', borderBottom: `1px solid ${THEME.border}`, display: 'flex', alignItems: 'center', gap: '12px' },
  logo: { width: '32px', height: '32px', borderRadius: '8px', background: `linear-gradient(135deg, ${THEME.accent}, #059669)`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', color: 'white', fontSize: '16px' },
  sidebarTitle: { fontSize: '14px', fontWeight: '600', color: THEME.text },
  sidebarNav: { padding: '12px', flex: 1 },
  navItem: { display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 12px', borderRadius: '6px', color: THEME.textMuted, cursor: 'pointer', fontSize: '14px', marginBottom: '4px', transition: 'all 0.15s', border: 'none', background: 'transparent', width: '100%', textAlign: 'left' },
  navItemActive: { backgroundColor: THEME.bgLighter, color: THEME.text },
  mainContent: { flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  header: { padding: '12px 24px', borderBottom: `1px solid ${THEME.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: THEME.bgDarker },
  headerTitle: { fontSize: '14px', color: THEME.textMuted, display: 'flex', alignItems: 'center', gap: '8px' },
  headerActions: { display: 'flex', alignItems: 'center', gap: '12px' },
  content: { flex: 1, overflow: 'auto', padding: '24px' },
  button: { display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '8px 16px', borderRadius: '6px', fontSize: '14px', fontWeight: '500', cursor: 'pointer', transition: 'all 0.15s', border: 'none' },
  buttonPrimary: { backgroundColor: THEME.accent, color: 'white' },
  buttonSecondary: { backgroundColor: THEME.bgLighter, color: THEME.text, border: `1px solid ${THEME.border}` },
  buttonGhost: { backgroundColor: 'transparent', color: THEME.textMuted },
  iconButton: { width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '6px', backgroundColor: 'transparent', color: THEME.textMuted, cursor: 'pointer', border: 'none', transition: 'all 0.15s' },
  dropZone: { border: `2px dashed ${THEME.border}`, borderRadius: '12px', padding: '60px 40px', textAlign: 'center', cursor: 'pointer', transition: 'all 0.2s', backgroundColor: THEME.bgDarker },
  dropZoneActive: { borderColor: THEME.accent, backgroundColor: 'rgba(16, 185, 129, 0.1)' },
  imageGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '16px' },
  imageCard: { position: 'relative', borderRadius: '8px', overflow: 'hidden', backgroundColor: THEME.bgDarker, border: `1px solid ${THEME.border}`, cursor: 'pointer', transition: 'all 0.2s' },
  imageCardThumbnail: { width: '100%', aspectRatio: '1', objectFit: 'cover', display: 'block' },
  imageCardOverlay: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: '8px', background: 'linear-gradient(transparent, rgba(0,0,0,0.8))' },
  statusBadge: { position: 'absolute', top: '8px', right: '8px', width: '24px', height: '24px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  modal: { position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  modalBackdrop: { position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)' },
  modalContent: { position: 'relative', backgroundColor: THEME.bgDarker, border: `1px solid ${THEME.border}`, borderRadius: '12px', width: '100%', maxWidth: '520px', maxHeight: '90vh', overflow: 'auto', margin: '16px' },
  modalHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: `1px solid ${THEME.border}` },
  modalBody: { padding: '20px' },
  input: { width: '100%', padding: '10px 12px', backgroundColor: THEME.bg, border: `1px solid ${THEME.border}`, borderRadius: '6px', color: THEME.text, fontSize: '14px', outline: 'none' },
  select: { width: '100%', padding: '10px 12px', backgroundColor: THEME.bg, border: `1px solid ${THEME.border}`, borderRadius: '6px', color: THEME.text, fontSize: '14px', outline: 'none', cursor: 'pointer' },
  label: { display: 'block', fontSize: '13px', fontWeight: '500', color: THEME.textMuted, marginBottom: '8px' },
  radioGroup: { display: 'flex', flexDirection: 'column', gap: '8px' },
  radioOption: { display: 'flex', alignItems: 'flex-start', gap: '12px', padding: '12px', backgroundColor: THEME.bg, border: `1px solid ${THEME.border}`, borderRadius: '8px', cursor: 'pointer', transition: 'all 0.15s' },
  radioOptionSelected: { borderColor: THEME.accent, backgroundColor: 'rgba(16, 185, 129, 0.1)' },
  progressBar: { height: '4px', backgroundColor: THEME.bgLighter, borderRadius: '2px', overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: THEME.accent, transition: 'width 0.3s' },
  toast: { position: 'fixed', bottom: '24px', right: '24px', padding: '12px 20px', backgroundColor: THEME.bgLighter, border: `1px solid ${THEME.border}`, borderRadius: '8px', color: THEME.text, fontSize: '14px', zIndex: 2000, display: 'flex', alignItems: 'center', gap: '10px', boxShadow: '0 4px 12px rgba(0,0,0,0.3)' },
  fieldGroup: { marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' },
  fieldRow: { display: 'flex', gap: '8px', alignItems: 'center' },
};

// ============================================================================
// COMPONENTS
// ============================================================================

const Modal = ({ isOpen, onClose, title, children }) => {
  if (!isOpen) return null;
  return (
    <div style={styles.modal}>
      <div style={styles.modalBackdrop} onClick={onClose} />
      <div style={styles.modalContent}>
        <div style={styles.modalHeader}>
          <h2 style={{ fontSize: '16px', fontWeight: '600', margin: 0 }}>{title}</h2>
          <button onClick={onClose} style={{ ...styles.iconButton, color: THEME.textMuted }}><XIcon /></button>
        </div>
        <div style={styles.modalBody}>{children}</div>
      </div>
    </div>
  );
};

const Toast = ({ message, type = 'info', onClose }) => {
  useEffect(() => { const timer = setTimeout(onClose, 3000); return () => clearTimeout(timer); }, [onClose]);
  const colors = { success: THEME.accent, error: THEME.danger, warning: THEME.warning, info: THEME.textMuted };
  return (
    <div style={{ ...styles.toast, borderLeft: `3px solid ${colors[type]}` }}>
      {type === 'success' && <CheckIcon />}
      {type === 'error' && <XIcon />}
      {type === 'warning' && <AlertIcon />}
      <span>{message}</span>
    </div>
  );
};

const SettingsModal = ({ isOpen, onClose, settings, onSettingsChange }) => {
  const [localSettings, setLocalSettings] = useState(settings);
  const [testStatus, setTestStatus] = useState({});
  const [ollamaModels, setOllamaModels] = useState([]);
  const [loadingModels, setLoadingModels] = useState(false);
  
  useEffect(() => { setLocalSettings(settings); }, [settings]);
  
  useEffect(() => {
    if (localSettings.aiProvider === 'ollama') {
      refreshOllamaModels();
    }
  }, [localSettings.aiProvider, localSettings.ollamaEndpoint]);
  
  const refreshOllamaModels = async () => {
    setLoadingModels(true);
    const models = await fetchOllamaModels(localSettings.ollamaEndpoint);
    setOllamaModels(models);
    setLoadingModels(false);
    if (models.length > 0 && !models.find(m => m.name === localSettings.ollamaModel)) {
      setLocalSettings(prev => ({ ...prev, ollamaModel: models[0].name }));
    }
  };
  
  const handleSave = () => { onSettingsChange(localSettings); onClose(); };
  
  const testConnection = async (provider) => {
    setTestStatus(prev => ({ ...prev, [provider]: 'testing' }));
    try {
      if (provider === 'claude' && localSettings.claudeApiKey) {
        const response = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': localSettings.claudeApiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: localSettings.claudeModel, max_tokens: 10, messages: [{ role: 'user', content: 'Hi' }] }),
        });
        setTestStatus(prev => ({ ...prev, [provider]: response.ok ? 'success' : 'error' }));
      } else if (provider === 'openai' && localSettings.openaiApiKey) {
        const response = await fetch('https://api.openai.com/v1/models', {
          headers: { 'Authorization': `Bearer ${localSettings.openaiApiKey}` },
        });
        setTestStatus(prev => ({ ...prev, [provider]: response.ok ? 'success' : 'error' }));
      } else if (provider === 'gemini' && localSettings.geminiApiKey) {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${localSettings.geminiApiKey}`);
        setTestStatus(prev => ({ ...prev, [provider]: response.ok ? 'success' : 'error' }));
      } else if (provider === 'ollama') {
        const response = await fetch(`${localSettings.ollamaEndpoint}/api/tags`);
        setTestStatus(prev => ({ ...prev, [provider]: response.ok ? 'success' : 'error' }));
      }
    } catch (e) {
      setTestStatus(prev => ({ ...prev, [provider]: 'error' }));
    }
  };
  
  const providers = [
    { id: 'claude', name: 'Claude (Anthropic)', desc: 'Claude vision models', keyField: 'claudeApiKey', modelField: 'claudeModel', keyPlaceholder: 'sk-ant-api...' },
    { id: 'openai', name: 'OpenAI', desc: 'GPT-4 Vision models', keyField: 'openaiApiKey', modelField: 'openaiModel', keyPlaceholder: 'sk-...' },
    { id: 'gemini', name: 'Google Gemini', desc: 'Gemini vision models', keyField: 'geminiApiKey', modelField: 'geminiModel', keyPlaceholder: 'AI...' },
    { id: 'ollama', name: 'Ollama (Local)', desc: 'Local vision models' },
    { id: 'demo', name: 'Demo Mode', desc: 'Simulated AI for testing UI' },
  ];
  
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Settings">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        <div>
          <label style={styles.label}>AI Provider</label>
          <div style={styles.radioGroup}>
            {providers.map(provider => (
              <div
                key={provider.id}
                onClick={() => setLocalSettings(prev => ({ ...prev, aiProvider: provider.id }))}
                style={{ ...styles.radioOption, ...(localSettings.aiProvider === provider.id ? styles.radioOptionSelected : {}) }}
              >
                <input type="radio" checked={localSettings.aiProvider === provider.id} onChange={() => {}} style={{ accentColor: THEME.accent, marginTop: '2px' }} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: '14px', fontWeight: '500', color: THEME.text }}>{provider.name}</div>
                  <div style={{ fontSize: '12px', color: THEME.textDim, marginTop: '2px' }}>{provider.desc}</div>
                  
                  {/* Claude, OpenAI, Gemini - show API key and model fields */}
                  {provider.keyField && localSettings.aiProvider === provider.id && (
                    <div style={styles.fieldGroup} onClick={e => e.stopPropagation()}>
                      <div>
                        <label style={{ fontSize: '11px', color: THEME.textDim, marginBottom: '4px', display: 'block' }}>API Key</label>
                        <input
                          type="password"
                          value={localSettings[provider.keyField] || ''}
                          onChange={(e) => setLocalSettings(prev => ({ ...prev, [provider.keyField]: e.target.value }))}
                          placeholder={provider.keyPlaceholder}
                          style={styles.input}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '11px', color: THEME.textDim, marginBottom: '4px', display: 'block' }}>Model</label>
                        <input
                          type="text"
                          value={localSettings[provider.modelField] || ''}
                          onChange={(e) => setLocalSettings(prev => ({ ...prev, [provider.modelField]: e.target.value }))}
                          placeholder={DEFAULT_MODELS[provider.id]}
                          style={styles.input}
                        />
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <button onClick={() => testConnection(provider.id)} style={{ ...styles.button, ...styles.buttonSecondary, padding: '6px 12px', fontSize: '12px' }}>
                          {testStatus[provider.id] === 'testing' ? <LoaderIcon size={14} /> : 'Test Connection'}
                        </button>
                        {testStatus[provider.id] === 'success' && <span style={{ color: THEME.accent, fontSize: '12px' }}>✓ Connected</span>}
                        {testStatus[provider.id] === 'error' && <span style={{ color: THEME.danger, fontSize: '12px' }}>✗ Failed</span>}
                      </div>
                    </div>
                  )}
                  
                  {/* Ollama - show endpoint and model dropdown */}
                  {provider.id === 'ollama' && localSettings.aiProvider === 'ollama' && (
                    <div style={styles.fieldGroup} onClick={e => e.stopPropagation()}>
                      <div>
                        <label style={{ fontSize: '11px', color: THEME.textDim, marginBottom: '4px', display: 'block' }}>Endpoint</label>
                        <input
                          type="text"
                          value={localSettings.ollamaEndpoint}
                          onChange={(e) => setLocalSettings(prev => ({ ...prev, ollamaEndpoint: e.target.value }))}
                          placeholder="http://localhost:11434"
                          style={styles.input}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '11px', color: THEME.textDim, marginBottom: '4px', display: 'block' }}>Model (detected from your system)</label>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <select
                            value={localSettings.ollamaModel}
                            onChange={(e) => setLocalSettings(prev => ({ ...prev, ollamaModel: e.target.value }))}
                            style={{ ...styles.select, flex: 1 }}
                            disabled={ollamaModels.length === 0}
                          >
                            {ollamaModels.length === 0 ? (
                              <option value="">No models found - is Ollama running?</option>
                            ) : (
                              ollamaModels.map(model => (
                                <option key={model.name} value={model.name}>{model.name}</option>
                              ))
                            )}
                          </select>
                          <button onClick={refreshOllamaModels} style={{ ...styles.iconButton, border: `1px solid ${THEME.border}` }} disabled={loadingModels}>
                            {loadingModels ? <LoaderIcon size={16} /> : <RefreshIcon />}
                          </button>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <button onClick={() => testConnection('ollama')} style={{ ...styles.button, ...styles.buttonSecondary, padding: '6px 12px', fontSize: '12px' }}>
                          {testStatus.ollama === 'testing' ? <LoaderIcon size={14} /> : 'Test Connection'}
                        </button>
                        {testStatus.ollama === 'success' && <span style={{ color: THEME.accent, fontSize: '12px' }}>✓ Connected ({ollamaModels.length} models)</span>}
                        {testStatus.ollama === 'error' && <span style={{ color: THEME.danger, fontSize: '12px' }}>✗ Cannot connect</span>}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
        
        <div>
          <label style={styles.label}>Filename Suffix</label>
          <input type="text" value={localSettings.filenameSuffix} onChange={(e) => setLocalSettings(prev => ({ ...prev, filenameSuffix: e.target.value }))} placeholder="_lora" style={styles.input} />
          <div style={{ fontSize: '11px', color: THEME.textDim, marginTop: '4px' }}>Added to end of filename (e.g., photo_lora.png)</div>
        </div>
        
        <div>
          <label style={{ ...styles.label, display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
            <input 
              type="checkbox" 
              checked={localSettings.renameFiles} 
              onChange={(e) => setLocalSettings(prev => ({ ...prev, renameFiles: e.target.checked }))} 
              style={{ accentColor: THEME.accent, width: '16px', height: '16px' }} 
            />
            Rename all files
          </label>
          {localSettings.renameFiles && (
            <div style={{ marginTop: '8px' }}>
              <input 
                type="text" 
                value={localSettings.baseFilename} 
                onChange={(e) => setLocalSettings(prev => ({ ...prev, baseFilename: e.target.value }))} 
                placeholder="e.g., Anime" 
                style={styles.input} 
              />
              <div style={{ fontSize: '11px', color: THEME.textDim, marginTop: '4px' }}>
                Files will be named: {localSettings.baseFilename || 'Name'}{localSettings.filenameSuffix}_1.png, {localSettings.baseFilename || 'Name'}{localSettings.filenameSuffix}_2.png, etc.
              </div>
            </div>
          )}
        </div>
        
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', paddingTop: '12px', borderTop: `1px solid ${THEME.border}` }}>
          <button onClick={onClose} style={{ ...styles.button, ...styles.buttonSecondary }}>Cancel</button>
          <button onClick={handleSave} style={{ ...styles.button, ...styles.buttonPrimary }}>Save Settings</button>
        </div>
      </div>
    </Modal>
  );
};

const DropZone = ({ onFilesSelected }) => {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef(null);
  
  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/'));
    if (files.length > 0) onFilesSelected(files);
  };
  
  return (
    <div
      onDragEnter={(e) => { e.preventDefault(); setIsDragging(true); }}
      onDragLeave={(e) => { e.preventDefault(); setIsDragging(false); }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      onClick={() => fileInputRef.current?.click()}
      style={{ ...styles.dropZone, ...(isDragging ? styles.dropZoneActive : {}) }}
    >
      <input ref={fileInputRef} type="file" multiple accept="image/*" onChange={(e) => { const files = Array.from(e.target.files).filter(f => f.type.startsWith('image/')); if (files.length > 0) onFilesSelected(files); }} style={{ display: 'none' }} />
      <div style={{ color: THEME.textDim, marginBottom: '16px' }}><FolderIcon /></div>
      <p style={{ fontSize: '16px', color: THEME.text, marginBottom: '8px' }}>Drop images here or click to browse</p>
      <p style={{ fontSize: '13px', color: THEME.textDim }}>Supports PNG, JPG, WEBP</p>
    </div>
  );
};

const ImageCard = ({ image, onClick, onDelete }) => {
  const statusColor = STATUS_COLORS[image.status];
  return (
    <div onClick={onClick} style={{ ...styles.imageCard, borderColor: image.status !== 'pending' ? statusColor : THEME.border }}>
      <img src={image.processedDataUrl || image.originalDataUrl} alt={image.filename} style={styles.imageCardThumbnail} />
      {image.status !== 'pending' && (
        <div style={{ ...styles.statusBadge, backgroundColor: statusColor }}>
          {image.status === 'success' && <CheckIcon />}
          {image.status === 'failed' && <XIcon />}
          {image.status === 'review' && <AlertIcon />}
          {image.status === 'analyzing' && <LoaderIcon size={14} />}
        </div>
      )}
      {onDelete && (
        <button onClick={(e) => { e.stopPropagation(); onDelete(image.id); }} style={{ position: 'absolute', top: '8px', right: image.status !== 'pending' ? '40px' : '8px', width: '28px', height: '28px', borderRadius: '6px', backgroundColor: 'rgba(0,0,0,0.6)', border: 'none', color: THEME.textMuted, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <TrashIcon />
        </button>
      )}
      <div style={styles.imageCardOverlay}>
        <p style={{ fontSize: '12px', color: THEME.text, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{image.filename}</p>
        <p style={{ fontSize: '11px', color: THEME.textDim, margin: '2px 0 0' }}>{image.targetDimensions?.width}×{image.targetDimensions?.height}</p>
      </div>
    </div>
  );
};

const CropCanvas = ({ image, crop, targetDimensions, onCropChange }) => {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragType, setDragType] = useState(null);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [scale, setScale] = useState(1);
  const [imgElement, setImgElement] = useState(null);
  
  useEffect(() => { const img = new Image(); img.onload = () => setImgElement(img); img.src = image.originalDataUrl; }, [image.originalDataUrl]);
  
  useEffect(() => {
    if (!canvasRef.current || !imgElement || !containerRef.current) return;
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const newScale = Math.min(container.clientWidth / image.originalWidth, container.clientHeight / image.originalHeight, 1);
    setScale(newScale);
    canvas.width = image.originalWidth * newScale;
    canvas.height = image.originalHeight * newScale;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imgElement, 0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const sc = { x: crop.x * newScale, y: crop.y * newScale, width: crop.width * newScale, height: crop.height * newScale };
    ctx.save();
    ctx.beginPath();
    ctx.rect(sc.x, sc.y, sc.width, sc.height);
    ctx.clip();
    ctx.drawImage(imgElement, 0, 0, canvas.width, canvas.height);
    ctx.restore();
    ctx.strokeStyle = THEME.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(sc.x, sc.y, sc.width, sc.height);
    ctx.fillStyle = THEME.accent;
    [{ x: sc.x, y: sc.y }, { x: sc.x + sc.width, y: sc.y }, { x: sc.x, y: sc.y + sc.height }, { x: sc.x + sc.width, y: sc.y + sc.height }].forEach(h => ctx.fillRect(h.x - 5, h.y - 5, 10, 10));
  }, [imgElement, image, crop, scale]);
  
  const getMousePos = (e) => { const rect = canvasRef.current.getBoundingClientRect(); return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale }; };
  
  const handleMouseDown = (e) => {
    const pos = getMousePos(e);
    const hs = 15 / scale;
    const corners = [{ type: 'nw', x: crop.x, y: crop.y }, { type: 'ne', x: crop.x + crop.width, y: crop.y }, { type: 'sw', x: crop.x, y: crop.y + crop.height }, { type: 'se', x: crop.x + crop.width, y: crop.y + crop.height }];
    for (const c of corners) { if (Math.abs(pos.x - c.x) < hs && Math.abs(pos.y - c.y) < hs) { setIsDragging(true); setDragType(c.type); setDragStart(pos); return; } }
    if (pos.x > crop.x && pos.x < crop.x + crop.width && pos.y > crop.y && pos.y < crop.y + crop.height) { setIsDragging(true); setDragType('move'); setDragStart(pos); }
  };
  
  const handleMouseMove = (e) => {
    if (!isDragging) return;
    const pos = getMousePos(e);
    const dx = pos.x - dragStart.x, dy = pos.y - dragStart.y;
    const ar = targetDimensions.width / targetDimensions.height;
    let nc = { ...crop };
    if (dragType === 'move') { nc.x = Math.max(0, Math.min(crop.x + dx, image.originalWidth - crop.width)); nc.y = Math.max(0, Math.min(crop.y + dy, image.originalHeight - crop.height)); }
    else {
      if (dragType === 'se') { nc.width = Math.max(50, crop.width + dx); nc.height = nc.width / ar; }
      else if (dragType === 'sw') { const nw = Math.max(50, crop.width - dx); nc.x = crop.x + (crop.width - nw); nc.width = nw; nc.height = nw / ar; }
      else if (dragType === 'ne') { nc.width = Math.max(50, crop.width + dx); const nh = nc.width / ar; nc.y = crop.y + (crop.height - nh); nc.height = nh; }
      else if (dragType === 'nw') { const nw = Math.max(50, crop.width - dx); const nh = nw / ar; nc.x = crop.x + (crop.width - nw); nc.y = crop.y + (crop.height - nh); nc.width = nw; nc.height = nh; }
      if (nc.x < 0) { nc.width += nc.x; nc.height = nc.width / ar; nc.x = 0; }
      if (nc.y < 0) { nc.height += nc.y; nc.width = nc.height * ar; nc.y = 0; }
      if (nc.x + nc.width > image.originalWidth) { nc.width = image.originalWidth - nc.x; nc.height = nc.width / ar; }
      if (nc.y + nc.height > image.originalHeight) { nc.height = image.originalHeight - nc.y; nc.width = nc.height * ar; }
    }
    setDragStart(pos);
    onCropChange(nc);
  };
  
  return (
    <div ref={containerRef} style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: THEME.bgDarker, borderRadius: '8px', overflow: 'hidden' }}>
      <canvas ref={canvasRef} onMouseDown={handleMouseDown} onMouseMove={handleMouseMove} onMouseUp={() => setIsDragging(false)} onMouseLeave={() => setIsDragging(false)} style={{ cursor: isDragging ? 'grabbing' : 'grab', maxWidth: '100%', maxHeight: '100%' }} />
    </div>
  );
};

const PreviewCanvas = ({ image, crop, targetDimensions }) => {
  const canvasRef = useRef(null);
  const [imgElement, setImgElement] = useState(null);
  useEffect(() => { const img = new Image(); img.onload = () => setImgElement(img); img.src = image.originalDataUrl; }, [image.originalDataUrl]);
  useEffect(() => {
    if (!canvasRef.current || !imgElement) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const scale = Math.min(280 / targetDimensions.width, 280 / targetDimensions.height);
    canvas.width = targetDimensions.width * scale;
    canvas.height = targetDimensions.height * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(imgElement, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
  }, [imgElement, crop, targetDimensions]);
  return (<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: THEME.bgDarker, borderRadius: '8px', padding: '16px', height: '100%' }}><canvas ref={canvasRef} style={{ border: `1px solid ${THEME.border}`, maxWidth: '100%', maxHeight: '100%' }} /></div>);
};

// ============================================================================
// MAIN APP
// ============================================================================

export default function LoRAImagePrepApp() {
  const [view, setView] = useState('prepare');
  const [images, setImages] = useState([]);
  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  const [galleryFilter, setGalleryFilter] = useState('all');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [processingMode, setProcessingMode] = useState('batch');
  const [outputFormat, setOutputFormat] = useState('png');
  const [jpgQuality, setJpgQuality] = useState(95);
  const [isProcessing, setIsProcessing] = useState(false);
  const [toast, setToast] = useState(null);
  const processingRef = useRef(false);
  
  const [settings, setSettings] = useState({
    aiProvider: 'demo',
    claudeApiKey: '',
    claudeModel: DEFAULT_MODELS.claude,
    openaiApiKey: '',
    openaiModel: DEFAULT_MODELS.openai,
    geminiApiKey: '',
    geminiModel: DEFAULT_MODELS.gemini,
    ollamaEndpoint: 'http://localhost:11434',
    ollamaModel: 'llava:latest',
    filenameSuffix: '_lora',
    renameFiles: false,
    baseFilename: '',
  });
  
  const showToast = (message, type = 'info') => setToast({ message, type });
  
  const handleFilesSelected = async (files) => {
    if (files.length === 0) return;
    const newImages = await Promise.all(files.map(async (file) => {
      const imageData = await loadImageFromFile(file);
      const targetDims = calculateTargetDimensions(imageData.width, imageData.height);
      const defaultCrop = calculateDefaultCrop(imageData.width, imageData.height, targetDims.width, targetDims.height);
      return { id: generateId(), filename: file.name, file, originalWidth: imageData.width, originalHeight: imageData.height, originalDataUrl: imageData.dataUrl, status: 'pending', cropRegion: defaultCrop, targetDimensions: { width: targetDims.width, height: targetDims.height }, aiAnalysis: null, processedDataUrl: null, exported: false, error: null };
    }));
    setImages(prev => [...prev, ...newImages]);
    showToast(`Added ${newImages.length} image(s)`, 'success');
  };
  
  const handleDeleteImage = (imageId) => setImages(prev => prev.filter(img => img.id !== imageId));
  
  const processImageWithAI = async (image) => {
    const prompt = createAIPrompt(image.targetDimensions.width, image.targetDimensions.height, image.originalWidth, image.originalHeight);
    let result;
    try {
      if (settings.aiProvider === 'demo') {
        result = await simulateDemoAI(image.originalWidth, image.originalHeight, image.targetDimensions.width, image.targetDimensions.height);
      } else if (settings.aiProvider === 'claude') {
        const response = await callClaudeAPI(settings.claudeApiKey, settings.claudeModel, image.originalDataUrl, prompt);
        result = parseAIResponse(response, image.originalWidth, image.originalHeight, image.targetDimensions.width, image.targetDimensions.height);
      } else if (settings.aiProvider === 'openai') {
        const response = await callOpenAIAPI(settings.openaiApiKey, settings.openaiModel, image.originalDataUrl, prompt);
        result = parseAIResponse(response, image.originalWidth, image.originalHeight, image.targetDimensions.width, image.targetDimensions.height);
      } else if (settings.aiProvider === 'gemini') {
        const response = await callGeminiAPI(settings.geminiApiKey, settings.geminiModel, image.originalDataUrl, prompt);
        result = parseAIResponse(response, image.originalWidth, image.originalHeight, image.targetDimensions.width, image.targetDimensions.height);
      } else if (settings.aiProvider === 'ollama') {
        const response = await callOllamaAPI(settings.ollamaEndpoint, settings.ollamaModel, image.originalDataUrl, prompt);
        result = parseAIResponse(response, image.originalWidth, image.originalHeight, image.targetDimensions.width, image.targetDimensions.height);
      }
      return { ...image, status: !result.success ? 'failed' : result.confidence < 0.7 ? 'review' : 'success', aiAnalysis: result, cropRegion: result.recommendedCrop, error: !result.success ? result.reasoning : null };
    } catch (error) {
      return { ...image, status: 'failed', error: error.message };
    }
  };
  
  const handleStartProcessing = async () => {
    if (images.length === 0) { showToast('No images to process', 'warning'); return; }
    setView('processing');
    setIsProcessing(true);
    processingRef.current = true;
    
    for (let i = 0; i < images.length; i++) {
      if (!processingRef.current) break;
      setCurrentImageIndex(i);
      setImages(prev => prev.map((img, idx) => idx === i ? { ...img, status: 'analyzing' } : img));
      const processedImage = await processImageWithAI(images[i]);
      const img = new Image();
      img.src = processedImage.originalDataUrl;
      await new Promise(resolve => { img.onload = resolve; });
      const processedDataUrl = cropAndResizeImage(img, processedImage.cropRegion, processedImage.targetDimensions.width, processedImage.targetDimensions.height, outputFormat === 'original' ? 'png' : outputFormat, jpgQuality / 100);
      setImages(prev => prev.map((img, idx) => idx === i ? { ...processedImage, processedDataUrl } : img));
      if (processingMode === 'sequential' && i < images.length - 1) { setIsProcessing(false); processingRef.current = false; setView('editor'); setCurrentImageIndex(i); return; }
    }
    setIsProcessing(false);
    processingRef.current = false;
    setView('results');
    showToast('Processing complete!', 'success');
  };
  
  const handleCropChange = (imageId, newCrop, newTargetDimensions) => setImages(prev => prev.map(img => img.id !== imageId ? img : { ...img, cropRegion: newCrop, targetDimensions: newTargetDimensions || img.targetDimensions }));
  
  const handleApply = async (imageId, finalCrop) => {
    const imageIndex = images.findIndex(i => i.id === imageId);
    const image = images[imageIndex];
    const img = new Image();
    img.src = image.originalDataUrl;
    await new Promise(resolve => { img.onload = resolve; });
    const processedDataUrl = cropAndResizeImage(img, finalCrop, image.targetDimensions.width, image.targetDimensions.height, outputFormat === 'original' ? 'png' : outputFormat, jpgQuality / 100);
    setImages(prev => prev.map(i => i.id === imageId ? { ...i, cropRegion: finalCrop, processedDataUrl, status: 'success' } : i));
    if (imageIndex < images.length - 1) setCurrentImageIndex(imageIndex + 1);
    else setView('results');
  };
  
  const handleExportAll = async () => {
    const successImages = images.filter(i => i.processedDataUrl);
    if (successImages.length === 0) { showToast('No processed images to export. Run processing first!', 'warning'); return; }
    
    // Validate base filename if rename is enabled
    if (settings.renameFiles && !settings.baseFilename.trim()) {
      showToast('Please enter a base filename in Settings', 'warning');
      return;
    }
    
    showToast(`Exporting ${successImages.length} image(s)...`, 'info');
    
    for (let i = 0; i < successImages.length; i++) {
      const image = successImages[i];
      await new Promise(resolve => setTimeout(resolve, 300));
      const extension = outputFormat === 'original' ? image.filename.split('.').pop() : outputFormat;
      
      let filename;
      if (settings.renameFiles && settings.baseFilename.trim()) {
        // Use base filename with number suffix
        const baseName = settings.baseFilename.trim();
        if (successImages.length === 1) {
          // Single image - no number needed
          filename = `${baseName}${settings.filenameSuffix}.${extension}`;
        } else {
          // Multiple images - add number
          filename = `${baseName}${settings.filenameSuffix}_${i + 1}.${extension}`;
        }
      } else {
        // Use original filename
        const baseName = image.filename.replace(/\.[^/.]+$/, '');
        filename = `${baseName}${settings.filenameSuffix}.${extension}`;
      }
      
      const blob = dataURLtoBlob(image.processedDataUrl);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }
    showToast(`Successfully exported ${successImages.length} image(s)`, 'success');
  };
  
  const currentImage = images[currentImageIndex];
  const counts = { total: images.length, success: images.filter(i => i.status === 'success').length, review: images.filter(i => i.status === 'review').length, failed: images.filter(i => i.status === 'failed').length };
  const filteredImages = images.filter(img => galleryFilter === 'all' ? true : img.status === galleryFilter);
  const hasProcessedImages = images.some(i => i.processedDataUrl);
  
  const getProviderDisplay = () => {
    switch (settings.aiProvider) {
      case 'claude': return `Claude (${settings.claudeModel})`;
      case 'openai': return `OpenAI (${settings.openaiModel})`;
      case 'gemini': return `Gemini (${settings.geminiModel})`;
      case 'ollama': return `Ollama (${settings.ollamaModel})`;
      default: return 'Demo Mode';
    }
  };

  return (
    <div style={styles.app}>
      <div style={styles.sidebar}>
        <div style={styles.sidebarHeader}>
          <div style={styles.logo}>L</div>
          <span style={styles.sidebarTitle}>LoRA Prep</span>
        </div>
        <nav style={styles.sidebarNav}>
          <button onClick={() => setView('prepare')} style={{ ...styles.navItem, ...(view === 'prepare' || view === 'processing' ? styles.navItemActive : {}) }}><UploadIcon /> Prepare</button>
          <button onClick={() => hasProcessedImages && setView('results')} style={{ ...styles.navItem, ...(view === 'results' ? styles.navItemActive : {}), opacity: hasProcessedImages ? 1 : 0.5 }}><CheckSquareIcon /> Results</button>
          <button onClick={() => setSettingsOpen(true)} style={styles.navItem}><GearIcon /> Settings</button>
        </nav>
        <div style={{ padding: '16px', borderTop: `1px solid ${THEME.border}`, marginTop: 'auto' }}>
          <div style={{ fontSize: '11px', color: THEME.textDim, marginBottom: '4px' }}>AI Provider</div>
          <div style={{ fontSize: '12px', color: THEME.textMuted, wordBreak: 'break-word' }}>{getProviderDisplay()}</div>
        </div>
      </div>
      
      <div style={styles.mainContent}>
        <div style={styles.header}>
          <div style={styles.headerTitle}><ChevronLeftIcon /><span>Dataset: lora_training</span></div>
          <div style={styles.headerActions}>
            {view === 'results' && <button onClick={handleExportAll} style={{ ...styles.button, ...styles.buttonPrimary }}><DownloadIcon /> Export All ({counts.success})</button>}
            {view === 'prepare' && images.length > 0 && <button onClick={handleStartProcessing} disabled={isProcessing} style={{ ...styles.button, ...styles.buttonPrimary }}>{isProcessing ? <LoaderIcon size={18} /> : <PlayIcon />} {isProcessing ? 'Processing...' : 'Start Processing'}</button>}
            <button onClick={() => document.getElementById('file-input').click()} style={{ ...styles.button, ...styles.buttonPrimary }}><PlusIcon /> Add Images</button>
            <input id="file-input" type="file" multiple accept="image/*" onChange={(e) => handleFilesSelected(Array.from(e.target.files))} style={{ display: 'none' }} />
          </div>
        </div>
        
        <div style={styles.content}>
          {view === 'prepare' && (
            images.length === 0 ? <DropZone onFilesSelected={handleFilesSelected} /> : (
              <>
                <div style={{ display: 'flex', gap: '24px', marginBottom: '20px', padding: '16px', backgroundColor: THEME.bgDarker, borderRadius: '8px', border: `1px solid ${THEME.border}` }}>
                  <div>
                    <label style={{ ...styles.label, marginBottom: '6px' }}>Processing Mode</label>
                    <div style={{ display: 'flex', gap: '12px' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', color: THEME.textMuted }}><input type="radio" checked={processingMode === 'batch'} onChange={() => setProcessingMode('batch')} style={{ accentColor: THEME.accent }} /> Batch</label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', color: THEME.textMuted }}><input type="radio" checked={processingMode === 'sequential'} onChange={() => setProcessingMode('sequential')} style={{ accentColor: THEME.accent }} /> One-by-one</label>
                    </div>
                  </div>
                  <div>
                    <label style={{ ...styles.label, marginBottom: '6px' }}>Output Format</label>
                    <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                      {['original', 'png', 'jpg'].map(fmt => (<label key={fmt} style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', color: THEME.textMuted }}><input type="radio" checked={outputFormat === fmt} onChange={() => setOutputFormat(fmt)} style={{ accentColor: THEME.accent }} /> {fmt.toUpperCase()}</label>))}
                      {outputFormat === 'jpg' && <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginLeft: '8px' }}><input type="range" min="50" max="100" value={jpgQuality} onChange={(e) => setJpgQuality(Number(e.target.value))} style={{ width: '80px', accentColor: THEME.accent }} /><span style={{ fontSize: '12px', color: THEME.textDim }}>{jpgQuality}%</span></div>}
                    </div>
                  </div>
                </div>
                <div style={styles.imageGrid}>{images.map(image => (<ImageCard key={image.id} image={image} onClick={() => { setCurrentImageIndex(images.findIndex(i => i.id === image.id)); setView('editor'); }} onDelete={handleDeleteImage} />))}</div>
              </>
            )
          )}
          
          {view === 'processing' && (
            <div style={{ maxWidth: '600px', margin: '0 auto' }}>
              <h2 style={{ fontSize: '18px', marginBottom: '20px' }}>Processing Images...</h2>
              <div style={{ ...styles.progressBar, marginBottom: '12px' }}><div style={{ ...styles.progressFill, width: `${(currentImageIndex / images.length) * 100}%` }} /></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: THEME.textMuted, marginBottom: '24px' }}><span>{currentImageIndex} of {images.length}</span><span>{Math.round((currentImageIndex / images.length) * 100)}%</span></div>
              {images[currentImageIndex] && <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px', backgroundColor: THEME.bgDarker, borderRadius: '8px', marginBottom: '16px' }}><LoaderIcon /><span>{images[currentImageIndex].filename}</span></div>}
              <div style={{ backgroundColor: THEME.bgDarker, borderRadius: '8px', padding: '12px', maxHeight: '300px', overflow: 'auto' }}>
                {images.slice(0, currentImageIndex).map(img => (<div key={img.id} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '8px 0', borderBottom: `1px solid ${THEME.border}`, fontSize: '13px' }}><span style={{ color: STATUS_COLORS[img.status] }}>{img.status === 'success' && '✓'}{img.status === 'review' && '⚠'}{img.status === 'failed' && '✗'}</span><span style={{ color: THEME.textMuted }}>{img.filename}</span></div>))}
              </div>
              <button onClick={() => { setIsProcessing(false); processingRef.current = false; setView('results'); }} style={{ ...styles.button, ...styles.buttonSecondary, marginTop: '20px' }}>Cancel</button>
            </div>
          )}
          
          {view === 'results' && (
            <>
              <div style={{ display: 'flex', gap: '24px', marginBottom: '20px', fontSize: '13px' }}><span style={{ color: THEME.accent }}>✓ {counts.success} Success</span><span style={{ color: THEME.warning }}>⚠ {counts.review} Review</span><span style={{ color: THEME.danger }}>✗ {counts.failed} Failed</span></div>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>{['all', 'success', 'review', 'failed'].map(f => (<button key={f} onClick={() => setGalleryFilter(f)} style={{ ...styles.button, ...(galleryFilter === f ? styles.buttonPrimary : styles.buttonGhost), padding: '6px 14px', fontSize: '13px' }}>{f.charAt(0).toUpperCase() + f.slice(1)}</button>))}</div>
              <div style={styles.imageGrid}>{filteredImages.map(image => (<ImageCard key={image.id} image={image} onClick={() => { setCurrentImageIndex(images.findIndex(i => i.id === image.id)); setView('editor'); }} />))}</div>
              {filteredImages.length === 0 && <div style={{ textAlign: 'center', color: THEME.textDim, padding: '60px' }}>No images match this filter</div>}
            </>
          )}
          
          {view === 'editor' && currentImage && (
            <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}><button onClick={() => setView(hasProcessedImages ? 'results' : 'prepare')} style={{ ...styles.button, ...styles.buttonGhost }}><ChevronLeftIcon /> Back</button><span style={{ fontSize: '14px', color: THEME.text }}>{currentImage.filename}</span></div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><button onClick={() => setCurrentImageIndex(Math.max(0, currentImageIndex - 1))} disabled={currentImageIndex === 0} style={{ ...styles.iconButton, opacity: currentImageIndex === 0 ? 0.3 : 1 }}><ChevronLeftIcon /></button><span style={{ fontSize: '13px', color: THEME.textMuted }}>{currentImageIndex + 1} / {images.length}</span><button onClick={() => setCurrentImageIndex(Math.min(images.length - 1, currentImageIndex + 1))} disabled={currentImageIndex === images.length - 1} style={{ ...styles.iconButton, opacity: currentImageIndex === images.length - 1 ? 0.3 : 1 }}><ChevronRightIcon /></button></div>
              </div>
              <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', minHeight: 0 }}>
                <div style={{ display: 'flex', flexDirection: 'column' }}><div style={{ fontSize: '12px', color: THEME.textDim, marginBottom: '8px' }}>Original (drag to adjust)</div><div style={{ flex: 1, minHeight: 0 }}><CropCanvas image={currentImage} crop={currentImage.cropRegion} targetDimensions={currentImage.targetDimensions} onCropChange={(newCrop) => handleCropChange(currentImage.id, newCrop)} /></div></div>
                <div style={{ display: 'flex', flexDirection: 'column' }}><div style={{ fontSize: '12px', color: THEME.textDim, marginBottom: '8px' }}>Preview</div><div style={{ flex: 1, minHeight: 0 }}><PreviewCanvas image={currentImage} crop={currentImage.cropRegion} targetDimensions={currentImage.targetDimensions} /></div></div>
              </div>
              <div style={{ marginTop: '16px', padding: '16px', backgroundColor: THEME.bgDarker, borderRadius: '8px', border: `1px solid ${THEME.border}` }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px', marginBottom: '16px', fontSize: '13px' }}>
                  <div><span style={{ color: THEME.textDim }}>Original:</span> <span style={{ color: THEME.text }}>{currentImage.originalWidth}×{currentImage.originalHeight}</span></div>
                  <div><span style={{ color: THEME.textDim }}>Target:</span> <span style={{ color: THEME.text }}>{currentImage.targetDimensions.width}×{currentImage.targetDimensions.height}</span></div>
                  {currentImage.aiAnalysis && <><div><span style={{ color: THEME.textDim }}>Confidence:</span> <span style={{ color: currentImage.aiAnalysis.confidence > 0.75 ? THEME.accent : THEME.warning }}>{Math.round(currentImage.aiAnalysis.confidence * 100)}%</span></div><div><span style={{ color: THEME.textDim }}>Status:</span> <span style={{ color: STATUS_COLORS[currentImage.status] }}>{currentImage.status}</span></div></>}
                </div>
                {currentImage.aiAnalysis?.reasoning && <div style={{ fontSize: '12px', color: THEME.textMuted, marginBottom: '16px' }}>{currentImage.aiAnalysis.reasoning}</div>}
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
                  <span style={{ fontSize: '13px', color: THEME.textDim }}>Target Shape:</span>
                  {['square', 'portrait', 'landscape'].map(type => { const isActive = currentImage.targetDimensions.width === TARGET_SIZES[type].width && currentImage.targetDimensions.height === TARGET_SIZES[type].height; return (<button key={type} onClick={() => { const nt = TARGET_SIZES[type]; const nc = calculateDefaultCrop(currentImage.originalWidth, currentImage.originalHeight, nt.width, nt.height); handleCropChange(currentImage.id, nc, nt); }} style={{ ...styles.button, padding: '6px 12px', fontSize: '12px', backgroundColor: isActive ? 'rgba(16, 185, 129, 0.2)' : THEME.bgLighter, color: isActive ? THEME.accent : THEME.textMuted, border: `1px solid ${isActive ? THEME.accent : THEME.border}` }}>{type.charAt(0).toUpperCase() + type.slice(1)}</button>); })}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <button onClick={() => { if (currentImage.aiAnalysis?.recommendedCrop) handleCropChange(currentImage.id, currentImage.aiAnalysis.recommendedCrop); }} style={{ ...styles.button, ...styles.buttonSecondary }}>Reset to AI</button>
                  <div style={{ display: 'flex', gap: '8px' }}><button onClick={() => currentImageIndex < images.length - 1 ? setCurrentImageIndex(currentImageIndex + 1) : setView('results')} style={{ ...styles.button, ...styles.buttonGhost }}>Skip</button><button onClick={() => handleApply(currentImage.id, currentImage.cropRegion)} style={{ ...styles.button, ...styles.buttonPrimary }}>Apply & Next</button></div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      
      <SettingsModal isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} settings={settings} onSettingsChange={setSettings} />
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } } * { box-sizing: border-box; margin: 0; padding: 0; } ::-webkit-scrollbar { width: 8px; height: 8px; } ::-webkit-scrollbar-track { background: ${THEME.bgDarker}; } ::-webkit-scrollbar-thumb { background: ${THEME.border}; border-radius: 4px; } ::-webkit-scrollbar-thumb:hover { background: ${THEME.borderLight}; }`}</style>
    </div>
  );
}
