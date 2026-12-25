package com.prepdesk.service;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.poi.hwpf.HWPFDocument;
import org.apache.poi.hwpf.extractor.WordExtractor;
import org.apache.poi.xwpf.extractor.XWPFWordExtractor;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

@Service
public class DocumentParserService {

    public String extractText(MultipartFile file) throws IOException {
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("Uploaded file is empty.");
        }

        String name = file.getOriginalFilename() == null
                ? "document.txt"
                : file.getOriginalFilename().toLowerCase(Locale.ROOT);
        byte[] bytes = file.getBytes();

        if (name.endsWith(".pdf")) {
            return extractPdf(bytes);
        }
        if (name.endsWith(".docx")) {
            return extractDocx(bytes);
        }
        if (name.endsWith(".doc")) {
            return extractDoc(bytes);
        }
        if (name.endsWith(".rtf")) {
            return stripRtf(new String(bytes, StandardCharsets.UTF_8));
        }

        return new String(bytes, StandardCharsets.UTF_8).trim();
    }

    private String extractPdf(byte[] bytes) throws IOException {
        try (PDDocument doc = Loader.loadPDF(bytes)) {
            PDFTextStripper stripper = new PDFTextStripper();
            return stripper.getText(doc).trim();
        }
    }

    private String extractDocx(byte[] bytes) throws IOException {
        try (XWPFDocument doc = new XWPFDocument(new ByteArrayInputStream(bytes));
             XWPFWordExtractor extractor = new XWPFWordExtractor(doc)) {
            return extractor.getText().trim();
        }
    }

    private String extractDoc(byte[] bytes) throws IOException {
        try (HWPFDocument doc = new HWPFDocument(new ByteArrayInputStream(bytes));
             WordExtractor extractor = new WordExtractor(doc)) {
            return extractor.getText().trim();
        } catch (Exception ex) {
            String utf8 = new String(bytes, StandardCharsets.UTF_8);
            if (utf8.trim().startsWith("{\\rtf")) {
                return stripRtf(utf8);
            }
            throw new IOException(
                    "Could not read .doc file. If password-protected, save as .docx or .pdf and retry.", ex);
        }
    }

    private String stripRtf(String rtf) {
        return rtf
                .replaceAll("\\\\par[d]?", "\n")
                .replaceAll("\\\\line", "\n")
                .replaceAll("\\\\tab", "\t")
                .replaceAll("\\\\[a-zA-Z]+(-?\\d+)? ?", "")
                .replaceAll("[{}]", "")
                .replaceAll("\\r?\\n{3,}", "\n\n")
                .trim();
    }
}
