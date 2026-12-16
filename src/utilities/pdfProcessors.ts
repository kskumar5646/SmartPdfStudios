// Thin lazy-loading facade preserving 100% identical public API while splitting engine chunks on demand.
export { parsePageRangeList, downloadBlob, uint8ArrayToBlob, formatBytes, analyzeTextToRichBlocks, rgbToColorFormats } from './processors/shared';
export type { OcrLanguageCode, OcrPreprocessMode, OcrLayoutMode, StampOrientationFix } from './processors/shared';
export type { CropImageOptions, WatermarkImgPosition, BlurImageRegionItem, ExtractedColorSwatch } from './processors/imageEngine';
export type { QrCodeRenderOptions, BarcodeRenderOptions, CertificateImageAnalysis, CertificateDesignData } from './processors/codeCreatorEngine';
export type { MergePdfEntry, MergePdfAdvancedOptions, CompressPdfOptions, CompressPdfResult, ExtractedPdfCell, ExtractedPdfRow, ExtractedPdfPage, OrganizePageStep, PdfPageSpecItem, PdfInfoResult, PdfComparisonResult, PdfEditElement, DetailedPdfFormField, PdfSearchMatchItem } from './processors/pdfEngine';

export async function compressImageFile(
  ...args: Parameters<typeof import('./processors/imageEngine').compressImageFile>
): ReturnType<typeof import('./processors/imageEngine').compressImageFile> {
  const m = await import('./processors/imageEngine');
  return m.compressImageFile(...args);
}

export async function compressImageToTargetSize(
  ...args: Parameters<typeof import('./processors/imageEngine').compressImageToTargetSize>
): ReturnType<typeof import('./processors/imageEngine').compressImageToTargetSize> {
  const m = await import('./processors/imageEngine');
  return m.compressImageToTargetSize(...args);
}

export async function resizeImageFile(
  ...args: Parameters<typeof import('./processors/imageEngine').resizeImageFile>
): ReturnType<typeof import('./processors/imageEngine').resizeImageFile> {
  const m = await import('./processors/imageEngine');
  return m.resizeImageFile(...args);
}

export async function cropImageFile(
  ...args: Parameters<typeof import('./processors/imageEngine').cropImageFile>
): ReturnType<typeof import('./processors/imageEngine').cropImageFile> {
  const m = await import('./processors/imageEngine');
  return m.cropImageFile(...args);
}

export async function mergePdfFiles(
  ...args: Parameters<typeof import('./processors/pdfEngine').mergePdfFiles>
): ReturnType<typeof import('./processors/pdfEngine').mergePdfFiles> {
  const m = await import('./processors/pdfEngine');
  return m.mergePdfFiles(...args);
}

export async function mergePdfAdvanced(
  ...args: Parameters<typeof import('./processors/pdfEngine').mergePdfAdvanced>
): ReturnType<typeof import('./processors/pdfEngine').mergePdfAdvanced> {
  const m = await import('./processors/pdfEngine');
  return m.mergePdfAdvanced(...args);
}

export async function compressPdfFile(
  ...args: Parameters<typeof import('./processors/pdfEngine').compressPdfFile>
): ReturnType<typeof import('./processors/pdfEngine').compressPdfFile> {
  const m = await import('./processors/pdfEngine');
  return m.compressPdfFile(...args);
}

export async function compressPdfAdvanced(
  ...args: Parameters<typeof import('./processors/pdfEngine').compressPdfAdvanced>
): ReturnType<typeof import('./processors/pdfEngine').compressPdfAdvanced> {
  const m = await import('./processors/pdfEngine');
  return m.compressPdfAdvanced(...args);
}

export async function splitPdfFile(
  ...args: Parameters<typeof import('./processors/pdfEngine').splitPdfFile>
): ReturnType<typeof import('./processors/pdfEngine').splitPdfFile> {
  const m = await import('./processors/pdfEngine');
  return m.splitPdfFile(...args);
}

export async function rotatePdfPages(
  ...args: Parameters<typeof import('./processors/pdfEngine').rotatePdfPages>
): ReturnType<typeof import('./processors/pdfEngine').rotatePdfPages> {
  const m = await import('./processors/pdfEngine');
  return m.rotatePdfPages(...args);
}

export async function watermarkPdfFile(
  ...args: Parameters<typeof import('./processors/pdfEngine').watermarkPdfFile>
): ReturnType<typeof import('./processors/pdfEngine').watermarkPdfFile> {
  const m = await import('./processors/pdfEngine');
  return m.watermarkPdfFile(...args);
}

export async function addPageNumbersToPdf(
  ...args: Parameters<typeof import('./processors/pdfEngine').addPageNumbersToPdf>
): ReturnType<typeof import('./processors/pdfEngine').addPageNumbersToPdf> {
  const m = await import('./processors/pdfEngine');
  return m.addPageNumbersToPdf(...args);
}

export async function addHeaderFooterToPdf(
  ...args: Parameters<typeof import('./processors/pdfEngine').addHeaderFooterToPdf>
): ReturnType<typeof import('./processors/pdfEngine').addHeaderFooterToPdf> {
  const m = await import('./processors/pdfEngine');
  return m.addHeaderFooterToPdf(...args);
}

export async function imagesToPdf(
  ...args: Parameters<typeof import('./processors/pdfEngine').imagesToPdf>
): ReturnType<typeof import('./processors/pdfEngine').imagesToPdf> {
  const m = await import('./processors/pdfEngine');
  return m.imagesToPdf(...args);
}

export async function imagesToPdfUltraScale(
  ...args: Parameters<typeof import('./processors/pdfEngine').imagesToPdfUltraScale>
): ReturnType<typeof import('./processors/pdfEngine').imagesToPdfUltraScale> {
  const m = await import('./processors/pdfEngine');
  return m.imagesToPdfUltraScale(...args);
}

export async function cropPdfFile(
  ...args: Parameters<typeof import('./processors/pdfEngine').cropPdfFile>
): ReturnType<typeof import('./processors/pdfEngine').cropPdfFile> {
  const m = await import('./processors/pdfEngine');
  return m.cropPdfFile(...args);
}

export async function getPdfPagesContent(
  ...args: Parameters<typeof import('./processors/pdfEngine').getPdfPagesContent>
): ReturnType<typeof import('./processors/pdfEngine').getPdfPagesContent> {
  const m = await import('./processors/pdfEngine');
  return m.getPdfPagesContent(...args);
}

export async function extractTextFromPdf(
  ...args: Parameters<typeof import('./processors/pdfEngine').extractTextFromPdf>
): ReturnType<typeof import('./processors/pdfEngine').extractTextFromPdf> {
  const m = await import('./processors/pdfEngine');
  return m.extractTextFromPdf(...args);
}

export async function extractPdfContentAdvanced(
  ...args: Parameters<typeof import('./processors/pdfEngine').extractPdfContentAdvanced>
): ReturnType<typeof import('./processors/pdfEngine').extractPdfContentAdvanced> {
  const m = await import('./processors/pdfEngine');
  return m.extractPdfContentAdvanced(...args);
}

export async function pdfToWordDocx(
  ...args: Parameters<typeof import('./processors/pdfEngine').pdfToWordDocx>
): ReturnType<typeof import('./processors/pdfEngine').pdfToWordDocx> {
  const m = await import('./processors/pdfEngine');
  return m.pdfToWordDocx(...args);
}

export async function pdfToWordUltraScale(
  ...args: Parameters<typeof import('./processors/pdfEngine').pdfToWordUltraScale>
): ReturnType<typeof import('./processors/pdfEngine').pdfToWordUltraScale> {
  const m = await import('./processors/pdfEngine');
  return m.pdfToWordUltraScale(...args);
}

export async function generateQrCodeCanvas(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').generateQrCodeCanvas>
): ReturnType<typeof import('./processors/codeCreatorEngine').generateQrCodeCanvas> {
  const m = await import('./processors/codeCreatorEngine');
  return m.generateQrCodeCanvas(...args);
}

export async function generateQrCodeOutput(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').generateQrCodeOutput>
): ReturnType<typeof import('./processors/codeCreatorEngine').generateQrCodeOutput> {
  const m = await import('./processors/codeCreatorEngine');
  return m.generateQrCodeOutput(...args);
}

export async function generateQrCodePdf(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').generateQrCodePdf>
): ReturnType<typeof import('./processors/codeCreatorEngine').generateQrCodePdf> {
  const m = await import('./processors/codeCreatorEngine');
  return m.generateQrCodePdf(...args);
}

export async function generateBarcodeCanvas(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').generateBarcodeCanvas>
): ReturnType<typeof import('./processors/codeCreatorEngine').generateBarcodeCanvas> {
  const m = await import('./processors/codeCreatorEngine');
  return m.generateBarcodeCanvas(...args);
}

export async function generateBarcodeOutput(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').generateBarcodeOutput>
): ReturnType<typeof import('./processors/codeCreatorEngine').generateBarcodeOutput> {
  const m = await import('./processors/codeCreatorEngine');
  return m.generateBarcodeOutput(...args);
}

export async function generateInvoicePdf(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').generateInvoicePdf>
): ReturnType<typeof import('./processors/codeCreatorEngine').generateInvoicePdf> {
  const m = await import('./processors/codeCreatorEngine');
  return m.generateInvoicePdf(...args);
}

export async function generateResumePdf(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').generateResumePdf>
): ReturnType<typeof import('./processors/codeCreatorEngine').generateResumePdf> {
  const m = await import('./processors/codeCreatorEngine');
  return m.generateResumePdf(...args);
}

export async function analyzeCertificateDesignImage(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').analyzeCertificateDesignImage>
): ReturnType<typeof import('./processors/codeCreatorEngine').analyzeCertificateDesignImage> {
  const m = await import('./processors/codeCreatorEngine');
  return m.analyzeCertificateDesignImage(...args);
}

export async function renderCertificateToCanvas(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').renderCertificateToCanvas>
): ReturnType<typeof import('./processors/codeCreatorEngine').renderCertificateToCanvas> {
  const m = await import('./processors/codeCreatorEngine');
  return m.renderCertificateToCanvas(...args);
}

export async function generateCertificatePdf(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').generateCertificatePdf>
): ReturnType<typeof import('./processors/codeCreatorEngine').generateCertificatePdf> {
  const m = await import('./processors/codeCreatorEngine');
  return m.generateCertificatePdf(...args);
}

export async function removePdfPages(
  ...args: Parameters<typeof import('./processors/pdfEngine').removePdfPages>
): ReturnType<typeof import('./processors/pdfEngine').removePdfPages> {
  const m = await import('./processors/pdfEngine');
  return m.removePdfPages(...args);
}

export async function reorderPdfPages(
  ...args: Parameters<typeof import('./processors/pdfEngine').reorderPdfPages>
): ReturnType<typeof import('./processors/pdfEngine').reorderPdfPages> {
  const m = await import('./processors/pdfEngine');
  return m.reorderPdfPages(...args);
}

export async function duplicatePdfPages(
  ...args: Parameters<typeof import('./processors/pdfEngine').duplicatePdfPages>
): ReturnType<typeof import('./processors/pdfEngine').duplicatePdfPages> {
  const m = await import('./processors/pdfEngine');
  return m.duplicatePdfPages(...args);
}

export async function renderPdfPageThumbnails(
  ...args: Parameters<typeof import('./processors/pdfEngine').renderPdfPageThumbnails>
): ReturnType<typeof import('./processors/pdfEngine').renderPdfPageThumbnails> {
  const m = await import('./processors/pdfEngine');
  return m.renderPdfPageThumbnails(...args);
}

export async function splitPdfAdvanced(
  ...args: Parameters<typeof import('./processors/pdfEngine').splitPdfAdvanced>
): ReturnType<typeof import('./processors/pdfEngine').splitPdfAdvanced> {
  const m = await import('./processors/pdfEngine');
  return m.splitPdfAdvanced(...args);
}

export async function removePdfPagesAdvanced(
  ...args: Parameters<typeof import('./processors/pdfEngine').removePdfPagesAdvanced>
): ReturnType<typeof import('./processors/pdfEngine').removePdfPagesAdvanced> {
  const m = await import('./processors/pdfEngine');
  return m.removePdfPagesAdvanced(...args);
}

export async function organizePdfAdvanced(
  ...args: Parameters<typeof import('./processors/pdfEngine').organizePdfAdvanced>
): ReturnType<typeof import('./processors/pdfEngine').organizePdfAdvanced> {
  const m = await import('./processors/pdfEngine');
  return m.organizePdfAdvanced(...args);
}

export async function duplicatePdfPagesAdvanced(
  ...args: Parameters<typeof import('./processors/pdfEngine').duplicatePdfPagesAdvanced>
): ReturnType<typeof import('./processors/pdfEngine').duplicatePdfPagesAdvanced> {
  const m = await import('./processors/pdfEngine');
  return m.duplicatePdfPagesAdvanced(...args);
}

export async function resizePdfPages(
  ...args: Parameters<typeof import('./processors/pdfEngine').resizePdfPages>
): ReturnType<typeof import('./processors/pdfEngine').resizePdfPages> {
  const m = await import('./processors/pdfEngine');
  return m.resizePdfPages(...args);
}

export async function editPdfMetadata(
  ...args: Parameters<typeof import('./processors/pdfEngine').editPdfMetadata>
): ReturnType<typeof import('./processors/pdfEngine').editPdfMetadata> {
  const m = await import('./processors/pdfEngine');
  return m.editPdfMetadata(...args);
}

export async function getPdfInfo(
  ...args: Parameters<typeof import('./processors/pdfEngine').getPdfInfo>
): ReturnType<typeof import('./processors/pdfEngine').getPdfInfo> {
  const m = await import('./processors/pdfEngine');
  return m.getPdfInfo(...args);
}

export async function pdfToExcelSpreadsheet(
  ...args: Parameters<typeof import('./processors/pdfEngine').pdfToExcelSpreadsheet>
): ReturnType<typeof import('./processors/pdfEngine').pdfToExcelSpreadsheet> {
  const m = await import('./processors/pdfEngine');
  return m.pdfToExcelSpreadsheet(...args);
}

export async function buildPdfExcelWorkbook(
  ...args: Parameters<typeof import('./processors/pdfEngine').buildPdfExcelWorkbook>
): ReturnType<typeof import('./processors/pdfEngine').buildPdfExcelWorkbook> {
  const m = await import('./processors/pdfEngine');
  return m.buildPdfExcelWorkbook(...args);
}

export async function pdfToPowerPointSlides(
  ...args: Parameters<typeof import('./processors/pdfEngine').pdfToPowerPointSlides>
): ReturnType<typeof import('./processors/pdfEngine').pdfToPowerPointSlides> {
  const m = await import('./processors/pdfEngine');
  return m.pdfToPowerPointSlides(...args);
}

export async function excelToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').excelToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').excelToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.excelToPdfDocument(...args);
}

export async function powerpointToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').powerpointToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').powerpointToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.powerpointToPdfDocument(...args);
}

export async function wordToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').wordToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').wordToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.wordToPdfDocument(...args);
}

export async function generateTextPdf(
  ...args: Parameters<typeof import('./processors/pdfEngine').generateTextPdf>
): ReturnType<typeof import('./processors/pdfEngine').generateTextPdf> {
  const m = await import('./processors/pdfEngine');
  return m.generateTextPdf(...args);
}

export async function htmlToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').htmlToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').htmlToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.htmlToPdfDocument(...args);
}

export async function generateBusinessLetterPdf(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').generateBusinessLetterPdf>
): ReturnType<typeof import('./processors/codeCreatorEngine').generateBusinessLetterPdf> {
  const m = await import('./processors/codeCreatorEngine');
  return m.generateBusinessLetterPdf(...args);
}

export async function generateEventPosterPdf(
  ...args: Parameters<typeof import('./processors/codeCreatorEngine').generateEventPosterPdf>
): ReturnType<typeof import('./processors/codeCreatorEngine').generateEventPosterPdf> {
  const m = await import('./processors/codeCreatorEngine');
  return m.generateEventPosterPdf(...args);
}

export async function redactPdfFile(
  ...args: Parameters<typeof import('./processors/pdfEngine').redactPdfFile>
): ReturnType<typeof import('./processors/pdfEngine').redactPdfFile> {
  const m = await import('./processors/pdfEngine');
  return m.redactPdfFile(...args);
}

export async function annotatePdfFile(
  ...args: Parameters<typeof import('./processors/pdfEngine').annotatePdfFile>
): ReturnType<typeof import('./processors/pdfEngine').annotatePdfFile> {
  const m = await import('./processors/pdfEngine');
  return m.annotatePdfFile(...args);
}

export async function flattenPdfAdvanced(
  ...args: Parameters<typeof import('./processors/pdfEngine').flattenPdfAdvanced>
): ReturnType<typeof import('./processors/pdfEngine').flattenPdfAdvanced> {
  const m = await import('./processors/pdfEngine');
  return m.flattenPdfAdvanced(...args);
}

export async function convertPdfToImage(
  ...args: Parameters<typeof import('./processors/pdfEngine').convertPdfToImage>
): ReturnType<typeof import('./processors/pdfEngine').convertPdfToImage> {
  const m = await import('./processors/pdfEngine');
  return m.convertPdfToImage(...args);
}

export async function convertPdfToAllImages(
  ...args: Parameters<typeof import('./processors/pdfEngine').convertPdfToAllImages>
): ReturnType<typeof import('./processors/pdfEngine').convertPdfToAllImages> {
  const m = await import('./processors/pdfEngine');
  return m.convertPdfToAllImages(...args);
}

export async function convertPdfToHtmlDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').convertPdfToHtmlDocument>
): ReturnType<typeof import('./processors/pdfEngine').convertPdfToHtmlDocument> {
  const m = await import('./processors/pdfEngine');
  return m.convertPdfToHtmlDocument(...args);
}

export async function convertPdfToPdfA(
  ...args: Parameters<typeof import('./processors/pdfEngine').convertPdfToPdfA>
): ReturnType<typeof import('./processors/pdfEngine').convertPdfToPdfA> {
  const m = await import('./processors/pdfEngine');
  return m.convertPdfToPdfA(...args);
}

export async function comparePdfDocuments(
  ...args: Parameters<typeof import('./processors/pdfEngine').comparePdfDocuments>
): ReturnType<typeof import('./processors/pdfEngine').comparePdfDocuments> {
  const m = await import('./processors/pdfEngine');
  return m.comparePdfDocuments(...args);
}

export async function odtToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').odtToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').odtToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.odtToPdfDocument(...args);
}

export async function odpToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').odpToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').odpToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.odpToPdfDocument(...args);
}

export async function rtfToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').rtfToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').rtfToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.rtfToPdfDocument(...args);
}

export async function hwpToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').hwpToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').hwpToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.hwpToPdfDocument(...args);
}

export async function epubToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').epubToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').epubToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.epubToPdfDocument(...args);
}

export async function pagesToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').pagesToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').pagesToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.pagesToPdfDocument(...args);
}

export async function zipToPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').zipToPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').zipToPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.zipToPdfDocument(...args);
}

export async function editPdfContent(
  ...args: Parameters<typeof import('./processors/pdfEngine').editPdfContent>
): ReturnType<typeof import('./processors/pdfEngine').editPdfContent> {
  const m = await import('./processors/pdfEngine');
  return m.editPdfContent(...args);
}

export async function inspectPdfFormFieldsDetailed(
  ...args: Parameters<typeof import('./processors/pdfEngine').inspectPdfFormFieldsDetailed>
): ReturnType<typeof import('./processors/pdfEngine').inspectPdfFormFieldsDetailed> {
  const m = await import('./processors/pdfEngine');
  return m.inspectPdfFormFieldsDetailed(...args);
}

export async function inspectPdfFormFields(
  ...args: Parameters<typeof import('./processors/pdfEngine').inspectPdfFormFields>
): ReturnType<typeof import('./processors/pdfEngine').inspectPdfFormFields> {
  const m = await import('./processors/pdfEngine');
  return m.inspectPdfFormFields(...args);
}

export async function fillPdfFormFields(
  ...args: Parameters<typeof import('./processors/pdfEngine').fillPdfFormFields>
): ReturnType<typeof import('./processors/pdfEngine').fillPdfFormFields> {
  const m = await import('./processors/pdfEngine');
  return m.fillPdfFormFields(...args);
}

export async function prepareSignatureRequestPdf(
  ...args: Parameters<typeof import('./processors/pdfEngine').prepareSignatureRequestPdf>
): ReturnType<typeof import('./processors/pdfEngine').prepareSignatureRequestPdf> {
  const m = await import('./processors/pdfEngine');
  return m.prepareSignatureRequestPdf(...args);
}

export async function repairPdfDocument(
  ...args: Parameters<typeof import('./processors/pdfEngine').repairPdfDocument>
): ReturnType<typeof import('./processors/pdfEngine').repairPdfDocument> {
  const m = await import('./processors/pdfEngine');
  return m.repairPdfDocument(...args);
}

export async function renderSinglePdfReaderPage(
  ...args: Parameters<typeof import('./processors/pdfEngine').renderSinglePdfReaderPage>
): ReturnType<typeof import('./processors/pdfEngine').renderSinglePdfReaderPage> {
  const m = await import('./processors/pdfEngine');
  return m.renderSinglePdfReaderPage(...args);
}

export async function upscaleImageFile(
  ...args: Parameters<typeof import('./processors/imageEngine').upscaleImageFile>
): ReturnType<typeof import('./processors/imageEngine').upscaleImageFile> {
  const m = await import('./processors/imageEngine');
  return m.upscaleImageFile(...args);
}

export async function removeImageBackground(
  ...args: Parameters<typeof import('./processors/imageEngine').removeImageBackground>
): ReturnType<typeof import('./processors/imageEngine').removeImageBackground> {
  const m = await import('./processors/imageEngine');
  return m.removeImageBackground(...args);
}

export async function generateMemeImage(
  ...args: Parameters<typeof import('./processors/imageEngine').generateMemeImage>
): ReturnType<typeof import('./processors/imageEngine').generateMemeImage> {
  const m = await import('./processors/imageEngine');
  return m.generateMemeImage(...args);
}

export async function editPhotoWithFilters(
  ...args: Parameters<typeof import('./processors/imageEngine').editPhotoWithFilters>
): ReturnType<typeof import('./processors/imageEngine').editPhotoWithFilters> {
  const m = await import('./processors/imageEngine');
  return m.editPhotoWithFilters(...args);
}

export async function rotateImageFile(
  ...args: Parameters<typeof import('./processors/imageEngine').rotateImageFile>
): ReturnType<typeof import('./processors/imageEngine').rotateImageFile> {
  const m = await import('./processors/imageEngine');
  return m.rotateImageFile(...args);
}

export async function renderHtmlToImage(
  ...args: Parameters<typeof import('./processors/imageEngine').renderHtmlToImage>
): ReturnType<typeof import('./processors/imageEngine').renderHtmlToImage> {
  const m = await import('./processors/imageEngine');
  return m.renderHtmlToImage(...args);
}

export async function watermarkImageFile(
  ...args: Parameters<typeof import('./processors/imageEngine').watermarkImageFile>
): ReturnType<typeof import('./processors/imageEngine').watermarkImageFile> {
  const m = await import('./processors/imageEngine');
  return m.watermarkImageFile(...args);
}

export async function blurImageRegion(
  ...args: Parameters<typeof import('./processors/imageEngine').blurImageRegion>
): ReturnType<typeof import('./processors/imageEngine').blurImageRegion> {
  const m = await import('./processors/imageEngine');
  return m.blurImageRegion(...args);
}

export async function extractTextFromImageOcr(
  ...args: Parameters<typeof import('./processors/imageEngine').extractTextFromImageOcr>
): ReturnType<typeof import('./processors/imageEngine').extractTextFromImageOcr> {
  const m = await import('./processors/imageEngine');
  return m.extractTextFromImageOcr(...args);
}

export async function signImageFile(
  ...args: Parameters<typeof import('./processors/imageEngine').signImageFile>
): ReturnType<typeof import('./processors/imageEngine').signImageFile> {
  const m = await import('./processors/imageEngine');
  return m.signImageFile(...args);
}

export async function searchPdfAdvanced(
  ...args: Parameters<typeof import('./processors/pdfEngine').searchPdfAdvanced>
): ReturnType<typeof import('./processors/pdfEngine').searchPdfAdvanced> {
  const m = await import('./processors/pdfEngine');
  return m.searchPdfAdvanced(...args);
}

export async function extractImageDominantColors(
  ...args: Parameters<typeof import('./processors/imageEngine').extractImageDominantColors>
): ReturnType<typeof import('./processors/imageEngine').extractImageDominantColors> {
  const m = await import('./processors/imageEngine');
  return m.extractImageDominantColors(...args);
}

export async function generateColorPaletteExportBlob(
  ...args: Parameters<typeof import('./processors/imageEngine').generateColorPaletteExportBlob>
): ReturnType<typeof import('./processors/imageEngine').generateColorPaletteExportBlob> {
  const m = await import('./processors/imageEngine');
  return m.generateColorPaletteExportBlob(...args);
}

export async function prepareSharePdfPacket(
  ...args: Parameters<typeof import('./processors/pdfEngine').prepareSharePdfPacket>
): ReturnType<typeof import('./processors/pdfEngine').prepareSharePdfPacket> {
  const m = await import('./processors/pdfEngine');
  return m.prepareSharePdfPacket(...args);
}

export async function protectPdfFile(
  ...args: Parameters<typeof import('./processors/pdfEngine').protectPdfFile>
): ReturnType<typeof import('./processors/pdfEngine').protectPdfFile> {
  const m = await import('./processors/pdfEngine');
  return m.protectPdfFile(...args);
}

export async function unlockPdfFile(
  ...args: Parameters<typeof import('./processors/pdfEngine').unlockPdfFile>
): ReturnType<typeof import('./processors/pdfEngine').unlockPdfFile> {
  const m = await import('./processors/pdfEngine');
  return m.unlockPdfFile(...args);
}

export async function analyzeStampOrientation(
  ...args: Parameters<typeof import('./processors/shared').analyzeStampOrientation>
): ReturnType<typeof import('./processors/shared').analyzeStampOrientation> {
  const m = await import('./processors/shared');
  return m.analyzeStampOrientation(...args);
}

export async function extractStampInkFromImageFile(
  ...args: Parameters<typeof import('./processors/shared').extractStampInkFromImageFile>
): ReturnType<typeof import('./processors/shared').extractStampInkFromImageFile> {
  const m = await import('./processors/shared');
  return m.extractStampInkFromImageFile(...args);
}

export async function drawOfficialStampImprint(
  ...args: Parameters<typeof import('./processors/shared').drawOfficialStampImprint>
): ReturnType<typeof import('./processors/shared').drawOfficialStampImprint> {
  const m = await import('./processors/shared');
  return m.drawOfficialStampImprint(...args);
}

export async function signPdfFile(
  ...args: Parameters<typeof import('./processors/pdfEngine').signPdfFile>
): ReturnType<typeof import('./processors/pdfEngine').signPdfFile> {
  const m = await import('./processors/pdfEngine');
  return m.signPdfFile(...args);
}

