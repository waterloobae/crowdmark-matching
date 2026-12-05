import { createWorker } from "tesseract.js";

const searchButton = document.querySelector("#search");
const collectButton = document.querySelector("#collect");
const status = document.querySelector("#status");
const count = document.querySelector("#count");
let workerPromise;

async function updateCount() {
  const { participantIds = [] } = await browser.storage.local.get("participantIds");
  count.textContent = `${participantIds.length} ${participantIds.length === 1 ? "ID" : "IDs"} collected`;
}

async function getActiveCrowdmarkTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith("https://app.crowdmark.com/")) {
    throw new Error("Open the Crowdmark matcher page first.");
  }
  return tab;
}

async function getBookletImage(tab) {
  const response = await browser.tabs.sendMessage(tab.id, { type: "get-booklet-image" });
  if (!response?.ok) {
    throw new Error(response?.error || "Could not locate the booklet image.");
  }
  return response;
}

async function fetchBookletImage(imageUrl) {
  const url = new URL(imageUrl);
  if (url.origin !== "https://assets.crowdmark.com") {
    throw new Error("The booklet image is not hosted by Crowdmark assets.");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  let response;
  try {
    response = await fetch(url.href, {
      credentials: "include",
      signal: controller.signal
    });
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("Loading the booklet image timed out. Try again.");
    }
    throw new Error("Could not load the booklet image. Check your connection and try again.");
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    throw new Error("Could not load the booklet image. Refresh Crowdmark and try again.");
  }
  return createImageBitmap(await response.blob());
}

function findOtsuThreshold(histogram, pixelCount) {
  let totalIntensity = 0;
  for (let value = 0; value < histogram.length; value += 1) {
    totalIntensity += value * histogram[value];
  }

  let backgroundCount = 0;
  let backgroundIntensity = 0;
  let bestVariance = -1;
  let threshold = 127;
  for (let value = 0; value < histogram.length; value += 1) {
    backgroundCount += histogram[value];
    if (backgroundCount === 0) continue;
    const foregroundCount = pixelCount - backgroundCount;
    if (foregroundCount === 0) break;

    backgroundIntensity += value * histogram[value];
    const backgroundMean = backgroundIntensity / backgroundCount;
    const foregroundMean = (totalIntensity - backgroundIntensity) / foregroundCount;
    const variance = backgroundCount * foregroundCount * (backgroundMean - foregroundMean) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      threshold = value;
    }
  }
  return threshold;
}

function cropDigitCell(image, index, { margin = 0.12, thresholdPixels = true } = {}) {
  const row = {
    x: image.width * 0.117,
    y: image.height * 0.515,
    width: image.width * 0.76,
    height: image.height * 0.045
  };
  const cellWidth = row.width / 17;
  const insetX = cellWidth * margin;
  const insetY = row.height * 0.06;
  const cropX = Math.floor(row.x + index * cellWidth + insetX);
  const cropY = Math.floor(row.y + insetY);
  const cropWidth = Math.floor(cellWidth - insetX * 2);
  const cropHeight = Math.floor(row.height - insetY * 2);
  if (cropY + cropHeight > image.height) {
    throw new Error("The booklet image is too small to locate its participant ID row.");
  }

  const output = document.createElement("canvas");
  const scale = 5;
  output.width = cropWidth * scale;
  output.height = cropHeight * scale;
  const context = output.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, cropX, cropY, cropWidth, cropHeight, 0, 0, output.width, output.height);

  const imageData = context.getImageData(0, 0, output.width, output.height);
  const grayscale = new Uint8Array(output.width * output.height);
  const histogram = new Uint32Array(256);
  for (let pixel = 0, offset = 0; pixel < grayscale.length; pixel += 1, offset += 4) {
    const value = Math.round(
      imageData.data[offset] * 0.299
      + imageData.data[offset + 1] * 0.587
      + imageData.data[offset + 2] * 0.114
    );
    grayscale[pixel] = value;
    histogram[value] += 1;
  }

  const threshold = thresholdPixels ? findOtsuThreshold(histogram, grayscale.length) : null;
  for (let pixel = 0, offset = 0; pixel < grayscale.length; pixel += 1, offset += 4) {
    const value = thresholdPixels
      ? (grayscale[pixel] > threshold ? 255 : 0)
      : grayscale[pixel];
    imageData.data[offset] = value;
    imageData.data[offset + 1] = value;
    imageData.data[offset + 2] = value;
    imageData.data[offset + 3] = 255;
  }
  context.putImageData(imageData, 0, 0);
  return output;
}

async function getOcrWorker() {
  if (!workerPromise) {
    workerPromise = createWorker("eng", 1, {
      workerPath: browser.runtime.getURL("vendor/worker.min.js"),
      workerBlobURL: false,
      corePath: browser.runtime.getURL("vendor/tesseract-core-lstm.wasm.js"),
      langPath: browser.runtime.getURL("vendor/lang/"),
      gzip: true,
      logger: (message) => {
        if (message.status === "recognizing text") {
          status.textContent = `Reading ID: ${Math.round(message.progress * 100)}%`;
        } else if (message.status === "loading tesseract core") {
          status.textContent = "Loading OCR engine...";
        } else if (message.status === "loading language traineddata") {
          status.textContent = "Loading OCR language data...";
        } else if (message.status === "initializing api") {
          status.textContent = "Starting OCR...";
        }
      }
    });
  }
  const worker = await workerPromise;
  await worker.setParameters({ tessedit_char_whitelist: "0123456789" });
  return worker;
}

async function readParticipantId(tab) {
  status.textContent = "Locating booklet image...";
  const imageInfo = await getBookletImage(tab);
  status.textContent = "Loading booklet image...";
  const image = await fetchBookletImage(imageInfo.imageUrl);
  try {
    const worker = await getOcrWorker();
    await worker.setParameters({ tessedit_pageseg_mode: "10" });
    let participantId = "";

    for (let index = 0; index < 17; index += 1) {
      status.textContent = `Reading digit ${index + 1}/17...`;
      const processed = cropDigitCell(image, index);
      let result = await worker.recognize(processed);
      let digits = result.data.text.replace(/\D/g, "");
      if (digits.length !== 1) {
        status.textContent = `Retrying digit ${index + 1}/17...`;
        const grayscaleCell = cropDigitCell(image, index, { margin: 0.05, thresholdPixels: false });
        result = await worker.recognize(grayscaleCell);
        digits = result.data.text.replace(/\D/g, "");
      }
      if (digits.length !== 1) {
        throw new Error(`OCR could not read digit ${index + 1} reliably (it detected ${digits.length}).`);
      }
      participantId += digits;
    }
    return participantId;
  } finally {
    image.close();
  }
}

async function getParticipantId() {
  const tab = await getActiveCrowdmarkTab();
  return { tab, participantId: await readParticipantId(tab) };
}

async function runAction(task) {
  searchButton.disabled = true;
  collectButton.disabled = true;
  status.textContent = "Reading booklet...";
  try {
    await task();
  } catch (error) {
    status.textContent = error.message || "Something went wrong.";
  } finally {
    searchButton.disabled = false;
    collectButton.disabled = false;
  }
}

searchButton.addEventListener("click", () => runAction(async () => {
  const { tab, participantId } = await getParticipantId();
  const searchId = participantId.replace(/^0+/, "") || "0";
  const response = await browser.tabs.sendMessage(tab.id, {
    type: "search-student",
    participantId: searchId
  });
  if (!response?.ok) {
    throw new Error(response?.error || "Could not fill the student search field.");
  }
  status.textContent = "Student search filled.";
}));

collectButton.addEventListener("click", () => runAction(async () => {
  const { participantId } = await getParticipantId();
  const { participantIds = [] } = await browser.storage.local.get("participantIds");
  const alreadyCollected = participantIds.includes(participantId);
  const updatedIds = alreadyCollected ? participantIds : [...participantIds, participantId];
  const csv = updatedIds.map((id) => `"${id}"`).join(",");

  await browser.storage.local.set({ participantIds: updatedIds, participantCsv: csv });
  await navigator.clipboard.writeText(csv);
  await updateCount();
  status.textContent = alreadyCollected ? "Already collected. CSV copied." : "ID added. CSV copied.";
}));

updateCount().catch(() => {
  count.textContent = "Collection unavailable";
});