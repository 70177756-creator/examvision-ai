export function frameMetrics(rgba, width, height) {
  if (!rgba || rgba.length !== width * height * 4 || width < 3 || height < 3) {
    throw new TypeError("Invalid preview frame");
  }
  const luma = new Float32Array(width * height);
  let brightness = 0;
  let paper = 0;
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    const value = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    luma[i] = value;
    brightness += value;
    if (value >= 150 && value <= 250) paper++;
  }
  brightness /= luma.length;
  let sharpness = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    sharpness += Math.abs(4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - width] - luma[i + width]);
    count++;
  }
  return { luma, brightness, sharpness: count ? sharpness / count : 0, paperCoverage: paper / luma.length };
}

export function frameDifference(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / a.length;
}

export function captureGuidance({ metrics, motion, sharpnessMin = 11.5, stableMax = 6.8, brightnessMin = 48, brightnessMax = 220, coverageMin = 0.12 }) {
  if (!metrics) return { ready: false, message: "Position the answer page inside the frame." };
  if (metrics.brightness < brightnessMin || metrics.brightness > brightnessMax) return { ready: false, message: "Improve lighting and avoid glare." };
  if (metrics.paperCoverage < coverageMin) return { ready: false, message: "Position the answer page inside the frame." };
  if (metrics.sharpness < sharpnessMin) return { ready: false, message: "Hold the camera closer and steady; the page looks blurry." };
  if (motion > stableMax) return { ready: false, message: "Hold the page steady." };
  return { ready: true, message: "Page steady and clear." };
}

export function shouldCapture({ auto, waitingForPageChange, ready, stableForMs, requiredMs = 1000 }) {
  return Boolean(auto && !waitingForPageChange && ready && stableForMs >= requiredMs);
}

export function reorderPages(pages, fromId, toIndex) {
  const from = pages.findIndex(page => page.id === fromId);
  if (from < 0 || !Number.isInteger(toIndex) || toIndex < 0 || toIndex >= pages.length) return pages;
  const next = [...pages];
  const [page] = next.splice(from, 1);
  next.splice(toIndex, 0, page);
  return next.map((item, index) => ({ ...item, pageNumber: index + 1 }));
}

export function rotatePage(page, direction = 1) {
  const rotation = (((page.rotation ?? 0) + direction * 90) % 360 + 360) % 360;
  return { ...page, rotation };
}

export function fingerprintMatch(a,b,nearThreshold=6){
  if(!a?.perceptual||!b?.perceptual||!/^[0-9a-f]{16}$/i.test(a.perceptual)||!/^[0-9a-f]{16}$/i.test(b.perceptual))return null;
  if(a.sha256&&a.sha256===b.sha256)return "exact";
  let x=BigInt("0x"+a.perceptual)^BigInt("0x"+b.perceptual),bits=0;
  while(x){bits++;x&=x-1n;}
  return bits<=nearThreshold?"near":null;
}
export function mergeOcrAnswers(current,extracted){
  const next={...current};for(const [id,value] of Object.entries(extracted||{})){const text=typeof value==="string"?value:(value?.selectedOption&&value.selectedOption!=="BLANK"?value.selectedOption:value?.text??"");if(text.trim()&&!String(next[id]||"").trim())next[id]=text;}
  return next;
}

export function replacePage(pages, oldId, replacement) {
  const index = pages.findIndex(page => page.id === oldId);
  if (index < 0) return pages;
  const next = [...pages];
  next[index] = { ...replacement, pageNumber: index + 1 };
  return next.map((page, i) => ({ ...page, pageNumber: i + 1 }));
}

export function removePage(pages, id) {
  return pages.filter(page => page.id !== id).map((page, index) => ({ ...page, pageNumber: index + 1 }));
}

export function cameraErrorMessage(error) {
  const name = error && typeof error === "object" ? error.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") return "Camera permission was denied. Allow camera access in browser settings or upload page images instead.";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return "No camera was found. Connect a webcam or upload page images instead.";
  if (name === "NotReadableError" || name === "TrackStartError") return "The camera is busy or unavailable. Close other camera apps or upload page images instead.";
  if (name === "OverconstrainedError") return "That camera mode is unavailable. Choose another camera or upload page images instead.";
  return "Camera access is unavailable in this browser or device. Upload page images instead.";
}

export async function requestCamera(mediaDevices, constraints) {
  if (!mediaDevices?.getUserMedia) throw Object.assign(new Error("Camera unsupported"), { name: "UnsupportedError" });
  return mediaDevices.getUserMedia(constraints);
}

export function postFormWithProgress(form, onProgress, createRequest = () => new XMLHttpRequest(), idempotencyKey) {
  return new Promise((resolve,reject)=>{
    const request=createRequest();
    request.open("POST","/api/scan");
    request.withCredentials=true;
    if(idempotencyKey)request.setRequestHeader?.("Idempotency-Key",idempotencyKey);
    request.upload.onprogress=(event)=>{if(event.lengthComputable)onProgress(Math.round(event.loaded/event.total*100));};
    request.onerror=()=>reject(new Error("Upload network error"));
    request.onabort=()=>reject(new Error("Upload cancelled"));
    request.onload=()=>{let data;try{data=JSON.parse(request.responseText||"{}");}catch{reject(new Error("Invalid scan response"));return;}resolve({ok:request.status>=200&&request.status<300,status:request.status,data});};
    request.send(form);
  });
}
