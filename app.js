
const $ = id => document.getElementById(id);

// DOM
const fileInput = $("fileInput");
const fileCard = $("fileCard");
const fileName = $("fileName");
const fileSize = $("fileSize");
const fileInfo = $("fileInfo");

const previewCanvas = $("previewCanvas");
const emptyPreview = $("emptyPreview");
const ctx = previewCanvas.getContext("2d");

const startOCR = $("startOCR");
const cancelOCR = $("cancelOCR");
const mergeBtn = $("mergeBtn");

const ocrResult = $("ocrResult");
const language = $("language");

const progressBar = $("progressBar");
const progressPercent = $("progressPercent");
const progressDetail = $("progressDetail");
const statusText = $("statusText");

const pageInfo = $("pageInfo");
const resultPageInfo = $("resultPageInfo");

const prevPage = $("prevPage");
const nextPage = $("nextPage");
const prevResult = $("prevResult");
const nextResult = $("nextResult");

const zoomValue = $("zoomValue");

const statSource = $("statSource");
const statLanguage = $("statLanguage");
const statChars = $("statChars");
const statWords = $("statWords");

// STATE
let currentFile = null;
let pdfDocument = null;
let currentPage = 1;
let totalPages = 1;

let zoom = 1;
let rotation = 0;

let selectedFilter = "original";

let worker = null;
let isProcessing = false;
let cancelRequested = false;

let pageResults = [];
let currentResultPage = 0;
let renderVersion = 0;


/* ==========================================
   UTILITIES
========================================== */

function formatSize(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / 1048576).toFixed(2) + " MB";
}

function updateProgress(percent, status, detail) {
    percent = Math.max(0, Math.min(100, percent));

    progressBar.style.width = percent + "%";
    progressPercent.textContent = Math.round(percent) + "%";

    statusText.textContent = status;
    progressDetail.textContent = detail;
}

function updateStatistics(text) {
    statChars.textContent = text.length;

    statWords.textContent = text.trim()
        ? text.trim().split(/\s+/).length
        : 0;
}

function getLanguageName(value) {
    return {
        "ind+eng": "Indonesia + English",
        "ind": "Indonesia",
        "eng": "English"
    }[value] || value;
}

function updateZoom() {
    zoomValue.textContent = Math.round(zoom * 100) + "%";
}

function updatePageNavigation() {
    pageInfo.textContent =
        `Halaman ${currentPage} dari ${totalPages}`;

    prevPage.disabled = currentPage <= 1;
    nextPage.disabled = currentPage >= totalPages;
}

function updateResultNavigation() {
    const total = pageResults.length;

    resultPageInfo.textContent = total
        ? `Halaman ${currentResultPage + 1} dari ${total}`
        : "Belum ada hasil";

    prevResult.disabled = currentResultPage <= 0;
    nextResult.disabled = currentResultPage >= total - 1;
}

function displayResult() {
    if (!pageResults.length) return;

    ocrResult.value = pageResults[currentResultPage] || "";

    updateStatistics(ocrResult.value);
    updateResultNavigation();
}

async function releaseWorker() {
    if (!worker) return;

    const oldWorker = worker;
    worker = null;

    try {
        await oldWorker.terminate();
    } catch (error) {
        console.warn(error);
    }
}


/* ==========================================
   FILE UPLOAD
========================================== */

fileInput.addEventListener("change", async event => {

    const file = event.target.files[0];

    if (!file) return;

    const allowed = [
        "application/pdf",
        "image/jpeg",
        "image/png",
        "image/webp"
    ];

    if (!allowed.includes(file.type)) {
        alert("Format file tidak didukung.");
        fileInput.value = "";
        return;
    }

    if (isProcessing) {
        alert("Batalkan OCR terlebih dahulu.");
        fileInput.value = "";
        return;
    }

    await releaseWorker();

    currentFile = file;

    pdfDocument = null;
    currentPage = 1;
    totalPages = 1;

    zoom = 1;
    rotation = 0;

    pageResults = [];
    currentResultPage = 0;

    ocrResult.value = "";

    fileCard.classList.remove("d-none");

    fileName.textContent = file.name;
    fileSize.textContent = formatSize(file.size);
    fileInfo.textContent = file.name;

    statSource.textContent =
        file.type === "application/pdf" ? "PDF" : "Gambar";

    statLanguage.textContent = getLanguageName(language.value);

    startOCR.disabled = false;
    mergeBtn.disabled = true;

    updateStatistics("");

    updateProgress(
        0,
        "Dokumen berhasil dimuat",
        "Dokumen siap diproses OCR"
    );

    try {
        if (file.type === "application/pdf") {
            await loadPDF(file);
        } else {
            await loadImage(file);
        }
    } catch (error) {
        console.error(error);
        alert("Gagal membuka dokumen: " + error.message);
        resetPreview();
    }

    updateZoom();
    updatePageNavigation();

    fileInput.value = "";
});


/* ==========================================
   LOAD IMAGE
========================================== */

async function loadImage(file) {

    pdfDocument = null;

    const url = URL.createObjectURL(file);

    try {
        const image = new Image();

        await new Promise((resolve, reject) => {
            image.onload = resolve;
            image.onerror = reject;
            image.src = url;
        });

        previewCanvas.width = image.naturalWidth;
        previewCanvas.height = image.naturalHeight;

        ctx.drawImage(
            image,
            0,
            0,
            image.naturalWidth,
            image.naturalHeight
        );

        emptyPreview.classList.add("d-none");
        previewCanvas.classList.remove("d-none");

        applyZoom();

    } finally {
        URL.revokeObjectURL(url);
    }

    totalPages = 1;
    currentPage = 1;

    updatePageNavigation();
}


/* ==========================================
   LOAD PDF
========================================== */

async function loadPDF(file) {

    if (!window.pdfjsLib) {
        throw new Error("PDF.js belum dimuat.");
    }

    const buffer = await file.arrayBuffer();

    const loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(buffer)
    });

    pdfDocument = await loadingTask.promise;

    totalPages = pdfDocument.numPages;
    currentPage = 1;

    await renderPDFPage(currentPage);
}


/* ==========================================
   RENDER PDF
========================================== */

async function renderPDFPage(pageNumber) {

    if (!pdfDocument) return;

    const version = ++renderVersion;

    const page = await pdfDocument.getPage(pageNumber);

    const viewport = page.getViewport({
        scale: 1.5,
        rotation
    });

    const canvas = document.createElement("canvas");

    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);

    await page.render({
        canvasContext: canvas.getContext("2d"),
        viewport
    }).promise;

    if (version !== renderVersion) return;

    previewCanvas.width = canvas.width;
    previewCanvas.height = canvas.height;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(canvas, 0, 0);

    emptyPreview.classList.add("d-none");
    previewCanvas.classList.remove("d-none");

    applyZoom();
    updatePageNavigation();
}


/* ==========================================
   PAGE NAVIGATION
========================================== */

prevPage.addEventListener("click", async () => {

    if (currentPage <= 1) return;

    currentPage--;

    if (pdfDocument) {
        await renderPDFPage(currentPage);
    }

    updatePageNavigation();
});

nextPage.addEventListener("click", async () => {

    if (currentPage >= totalPages) return;

    currentPage++;

    if (pdfDocument) {
        await renderPDFPage(currentPage);
    }

    updatePageNavigation();
});


/* ==========================================
   ZOOM
========================================== */

function applyZoom() {

    previewCanvas.style.transform = `scale(${zoom})`;
    previewCanvas.style.transformOrigin = "center center";

    updateZoom();
}

$("zoomIn").addEventListener("click", () => {
    zoom = Math.min(zoom + 0.2, 4);
    applyZoom();
});

$("zoomOut").addEventListener("click", () => {
    zoom = Math.max(zoom - 0.2, 0.2);
    applyZoom();
});

$("fitBtn").addEventListener("click", () => {

    zoom = 1;

    previewCanvas.style.maxWidth = "100%";
    previewCanvas.style.maxHeight = "100%";

    applyZoom();
});


/* ==========================================
   ROTATE
========================================== */

$("rotateBtn").addEventListener("click", async () => {

    rotation = (rotation + 90) % 360;

    if (pdfDocument) {
        await renderPDFPage(currentPage);
        return;
    }

    const oldWidth = previewCanvas.width;
    const oldHeight = previewCanvas.height;

    const tempCanvas = document.createElement("canvas");

    tempCanvas.width = oldHeight;
    tempCanvas.height = oldWidth;

    const tempCtx = tempCanvas.getContext("2d");

     tempCtx.translate(oldHeight / 2, oldWidth / 2);
    tempCtx.rotate(Math.PI / 2);

    tempCtx.drawImage(
        previewCanvas,
        -oldWidth / 2,
        -oldHeight / 2
    );

    previewCanvas.width = tempCanvas.width;
    previewCanvas.height = tempCanvas.height;

    ctx.drawImage(tempCanvas, 0, 0);

    applyZoom();
});


/* ==========================================
   FILTER BUTTONS
========================================== */

document.querySelectorAll(".filter").forEach(button => {

    button.addEventListener("click", () => {

        document.querySelectorAll(".filter").forEach(btn => {
            btn.classList.remove("active", "btn-outline-success");
            btn.classList.add("btn-outline-secondary");
        });

        button.classList.add("active", "btn-outline-success");
        button.classList.remove("btn-outline-secondary");

        selectedFilter = button.dataset.filter;

    });

});


/* ==========================================
   IMAGE PREPROCESSING
========================================== */

function preprocessCanvas(source) {

    const canvas = document.createElement("canvas");

    canvas.width = source.width;
    canvas.height = source.height;

    const context = canvas.getContext("2d", {
        willReadFrequently: true
    });

    context.drawImage(source, 0, 0);

    if (selectedFilter === "original") {
        return canvas;
    }

    const imageData = context.getImageData(
        0,
        0,
        canvas.width,
        canvas.height
    );

    const data = imageData.data;

    for (let i = 0; i < data.length; i += 4) {

        const gray =
            0.299 * data[i] +
            0.587 * data[i + 1] +
            0.114 * data[i + 2];

        if (selectedFilter === "gray") {

            data[i] = gray;
            data[i + 1] = gray;
            data[i + 2] = gray;

        } else if (selectedFilter === "bw") {

            const value = gray > 160 ? 255 : 0;

            data[i] = value;
            data[i + 1] = value;
            data[i + 2] = value;

        }

    }

    context.putImageData(imageData, 0, 0);

    return canvas;
}


/* ==========================================
   GET OCR CANVAS
========================================== */

async function getOCRCanvas(pageNumber) {

    if (!pdfDocument) {
        return preprocessCanvas(previewCanvas);
    }

    const page = await pdfDocument.getPage(pageNumber);

    const viewport = page.getViewport({
        scale: 2.5,
        rotation
    });

    const canvas = document.createElement("canvas");

    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);

    const context = canvas.getContext("2d", {
        willReadFrequently: true
    });

    await page.render({
        canvasContext: context,
        viewport
    }).promise;

    return preprocessCanvas(canvas);
}


/* ==========================================
   START OCR
========================================== */

startOCR.addEventListener("click", async () => {

    if (!currentFile || isProcessing) return;

    isProcessing = true;
    cancelRequested = false;

    pageResults = [];
    currentResultPage = 0;

    ocrResult.value = "";

    startOCR.disabled = true;
    cancelOCR.disabled = false;
    mergeBtn.disabled = true;

    const selectedLanguage = language.value;

    statLanguage.textContent =
        getLanguageName(selectedLanguage);

    const pages = pdfDocument ? totalPages : 1;

    try {

        updateProgress(
            0,
            "Menyiapkan OCR",
            "Memuat mesin pengenalan teks..."
        );

        worker = await Tesseract.createWorker(
            selectedLanguage,
            1,
            {
                logger: message => {

                    if (message.status === "recognizing text") {

                        const percent =
                            ((pageResults.length + message.progress) / pages) * 100;

                        updateProgress(
                            percent,
                            "Membaca dokumen",
                            `Memproses halaman ${pageResults.length + 1} dari ${pages}`
                        );

                    }

                }
            }
        );

        for (let page = 1; page <= pages; page++) {

            if (cancelRequested) break;

            updateProgress(
                (pageResults.length / pages) * 100,
                "Memproses OCR",
                `Menyiapkan halaman ${page} dari ${pages}`
            );

            const canvas = await getOCRCanvas(page);

            if (cancelRequested) break;

            const result = await worker.recognize(canvas);

            if (cancelRequested) break;

            pageResults.push(result.data.text.trim());

            currentResultPage = pageResults.length - 1;

            displayResult();

        }

        if (cancelRequested) {

            updateProgress(
                0,
                "OCR dibatalkan",
                "Proses dihentikan oleh pengguna"
            );

        } else {

            updateProgress(
                100,
                "OCR selesai",
                `${pageResults.length} halaman berhasil diproses`
            );

        }

        mergeBtn.disabled = pageResults.length < 2;

    } catch (error) {

        console.error("OCR Error:", error);

        updateProgress(
            0,
            "OCR gagal",
            error.message || "Terjadi kesalahan OCR"
        );

        alert("OCR gagal: " + error.message);

    } finally {

        await releaseWorker();

        isProcessing = false;

        startOCR.disabled = !currentFile;
        cancelOCR.disabled = true;

        if (pageResults.length > 0) {
            displayResult();
        }

    }

});


/* ==========================================
   CANCEL OCR
========================================== */

cancelOCR.addEventListener("click", () => {

    if (!isProcessing) return;

    cancelRequested = true;
    cancelOCR.disabled = true;

    statusText.textContent = "Membatalkan OCR...";

    progressDetail.textContent =
        "Menunggu proses OCR dihentikan.";

});


/* ==========================================
   RESULT NAVIGATION
========================================== */

prevResult.addEventListener("click", () => {

    if (currentResultPage <= 0) return;

    currentResultPage--;

    displayResult();

});

nextResult.addEventListener("click", () => {

    if (currentResultPage >= pageResults.length - 1) return;

    currentResultPage++;

    displayResult();

});


/* ==========================================
   MERGE ALL PAGES
========================================== */

mergeBtn.addEventListener("click", () => {

    if (!pageResults.length) return;

    const merged = pageResults
        .map((text, index) => {

            return `========== HALAMAN ${index + 1} ==========\n\n${text}`;

        })
        .join("\n\n");

    ocrResult.value = merged;

    updateStatistics(merged);

    resultPageInfo.textContent =
        `Semua halaman digabung (${pageResults.length} halaman)`;

});


/* ==========================================
   MANUAL RESULT EDITING
========================================== */

ocrResult.addEventListener("input", () => {

    updateStatistics(ocrResult.value);

});


/* ==========================================
   SELECT ALL
========================================== */

$("selectAllBtn").addEventListener("click", () => {

    ocrResult.focus();
    ocrResult.select();

});


/* ==========================================
   COPY RESULT
========================================== */

$("copyBtn").addEventListener("click", async () => {

    const text = ocrResult.value;

    if (!text.trim()) {
        alert("Tidak ada teks untuk disalin.");
        return;
    }

    try {

        await navigator.clipboard.writeText(text);

        alert("Hasil OCR berhasil disalin!");

    } catch (error) {

        ocrResult.select();
        document.execCommand("copy");

        alert("Teks berhasil disalin.");

    }

});


/* ==========================================
   DOWNLOAD TXT
========================================== */

$("downloadBtn").addEventListener("click", () => {

    const text = ocrResult.value;

    if (!text.trim()) {
        alert("Tidak ada hasil OCR.");
        return;
    }

    const blob = new Blob(
        [text],
        { type: "text/plain;charset=utf-8" }
    );

    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");

    const name = currentFile
        ? currentFile.name.replace(/\.[^/.]+$/, "")
        : "hasil-ocr";

    link.href = url;
    link.download = name + "-hasil-ocr.txt";

    document.body.appendChild(link);

    link.click();

    link.remove();

    URL.revokeObjectURL(url);

});


/* ==========================================
   CLEAR RESULT
========================================== */

$("clearBtn").addEventListener("click", () => {

    if (!confirm("Bersihkan hasil OCR?")) return;

    pageResults = [];
    currentResultPage = 0;

    ocrResult.value = "";

    mergeBtn.disabled = true;

    updateStatistics("");

    updateResultNavigation();

});


/* ==========================================
   REMOVE FILE
========================================== */

$("removeFile").addEventListener("click", async () => {

    if (isProcessing) {
        alert("Batalkan OCR terlebih dahulu.");
        return;
    }

    await releaseWorker();

    currentFile = null;
    pdfDocument = null;

    pageResults = [];
    currentResultPage = 0;

    currentPage = 1;
    totalPages = 1;

    zoom = 1;
    rotation = 0;

    selectedFilter = "original";

    fileCard.classList.add("d-none");

    fileInfo.textContent = "Belum ada dokumen";

    startOCR.disabled = true;
    cancelOCR.disabled = true;
    mergeBtn.disabled = true;

    ocrResult.value = "";

    resetPreview();

    updateStatistics("");

    updateProgress(
        0,
        "Menunggu dokumen",
        "Upload dokumen untuk memulai OCR"
    );

    updateResultNavigation();
    updatePageNavigation();
    updateZoom();

});


/* ==========================================
   RESET PREVIEW
========================================== */

function resetPreview() {

    renderVersion++;

    ctx.clearRect(
        0,
        0,
        previewCanvas.width,
        previewCanvas.height
    );

    previewCanvas.classList.add("d-none");

    emptyPreview.classList.remove("d-none");

    previewCanvas.style.transform = "none";

    previewCanvas.style.maxWidth = "100%";
    previewCanvas.style.maxHeight = "100%";

    pageInfo.textContent = "Halaman 0 dari 0";

    prevPage.disabled = true;
    nextPage.disabled = true;

}


/* ==========================================
   LANGUAGE CHANGE
========================================== */

language.addEventListener("change", () => {

    statLanguage.textContent =
        getLanguageName(language.value);

});


/* ==========================================
   INITIALIZATION
========================================== */

updateZoom();

updateProgress(
    0,
    "Menunggu dokumen",
    "Upload dokumen untuk memulai OCR"
);

updateResultNavigation();

updatePageNavigation();

console.log("OCR Scanner berhasil dijalankan.");