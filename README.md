# Crowdmark Participant Tools

Firefox add-on for matching scanned Crowdmark booklets to students and collecting participant IDs as quoted CSV.

The toolbar button opens a persistent sidebar, rather than a temporary toolbar popup. It remains open while you use other tabs and closes only when you close the sidebar or disable the add-on.

## Build and load in Firefox

1. Run `npm install` once.
2. Run `npm run build`. The generated, self-contained extension is in `dist/`.
3. In Firefox, open `about:debugging#/runtime/this-firefox`.
4. Choose **Load Temporary Add-on...** and select `dist/manifest.json`.
5. Refresh the Crowdmark matcher tab, then click the add-on toolbar button.

The first OCR run initializes local Tesseract assets and may take a few seconds. The extension crops and thresholds the ID row with the browser canvas, then runs OCR locally; booklet images and IDs are not sent to an OCR service. The build downloads the English Tesseract model once and packages it locally.

## Actions

- **Extract Participant ID** OCRs the participant-ID row from the booklet cover image, removes leading zeroes, and fills the `Search for a student` field.
- **Add ID + copy CSV** stores the original ID once and copies the full collection as comma-separated double-quoted fields. Leading zeroes are preserved in CSV.

The OCR crop uses the current Crowdmark cover-page layout. It requires the booklet cover to be visible and the image to be served from `assets.crowdmark.com`.