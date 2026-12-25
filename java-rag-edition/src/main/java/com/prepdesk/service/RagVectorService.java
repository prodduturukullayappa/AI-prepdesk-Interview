package com.prepdesk.service;

import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * In-memory RAG vector store using chunking, Gemini embeddings, and cosine similarity.
 * Swap the ConcurrentHashMap for pgvector / Qdrant / Milvus in production.
 */
@Service
public class RagVectorService {

    public record TextChunk(String id, String docId, String docTitle, int chunkIndex, String text, double[] embedding) {}
    public record ScoredChunk(TextChunk chunk, double score) {}

    private static final int CHUNK_SIZE = 750;
    private static final int CHUNK_OVERLAP = 150;

    private final GeminiLlmService llmService;
    private final Map<String, List<TextChunk>> docChunks = new ConcurrentHashMap<>();

    public RagVectorService(GeminiLlmService llmService) {
        this.llmService = llmService;
    }

    public int indexDocument(String docId, String docTitle, String fullText) {
        List<String> rawChunks = splitIntoChunks(fullText, CHUNK_SIZE, CHUNK_OVERLAP);
        List<TextChunk> indexed = new ArrayList<>();

        for (int i = 0; i < rawChunks.size(); i++) {
            String chunkText = rawChunks.get(i);
            double[] vector = llmService.embedText(chunkText);
            indexed.add(new TextChunk(
                    docId + "_c" + i,
                    docId,
                    docTitle,
                    i + 1,
                    chunkText,
                    vector
            ));
        }

        docChunks.put(docId, indexed);
        return indexed.size();
    }

    public void removeDocument(String docId) {
        docChunks.remove(docId);
    }

    public List<ScoredChunk> retrieveTopK(String docId, String query, int topK) {
        List<TextChunk> candidates = docId == null || docId.isBlank()
                ? docChunks.values().stream().flatMap(List::stream).toList()
                : docChunks.getOrDefault(docId, List.of());

        if (candidates.isEmpty()) {
            return List.of();
        }

        double[] queryEmbedding = llmService.embedText(query);

        return candidates.stream()
                .map(chunk -> new ScoredChunk(chunk, cosineSimilarity(queryEmbedding, chunk.embedding())))
                .sorted(Comparator.comparingDouble(ScoredChunk::score).reversed())
                .limit(Math.max(1, topK))
                .toList();
    }

    public String formatContextForPrompt(List<ScoredChunk> matches) {
        StringBuilder sb = new StringBuilder();
        for (ScoredChunk scored : matches) {
            TextChunk c = scored.chunk();
            sb.append("[Source: ").append(c.docTitle())
              .append(" · Chunk ").append(c.chunkIndex())
              .append(String.format(" · Relevance %.2f", scored.score()))
              .append("]\n")
              .append(c.text())
              .append("\n\n");
        }
        return sb.toString().trim();
    }

    private List<String> splitIntoChunks(String text, int maxChars, int overlap) {
        String normalized = text == null ? "" : text.replaceAll("\\r\\n", "\n").trim();
        List<String> chunks = new ArrayList<>();
        if (normalized.isEmpty()) {
            return chunks;
        }

        int start = 0;
        while (start < normalized.length()) {
            int end = Math.min(start + maxChars, normalized.length());
            if (end < normalized.length()) {
                int lastBreak = normalized.lastIndexOf("\n\n", end);
                if (lastBreak <= start + maxChars / 2) {
                    lastBreak = normalized.lastIndexOf(". ", end);
                }
                if (lastBreak > start + maxChars / 2) {
                    end = lastBreak + 1;
                }
            }
            String piece = normalized.substring(start, end).trim();
            if (!piece.isEmpty()) {
                chunks.add(piece);
            }
            if (end >= normalized.length()) break;
            start = Math.max(end - overlap, start + 1);
        }
        return chunks;
    }

    private double cosineSimilarity(double[] a, double[] b) {
        if (a == null || b == null || a.length == 0 || a.length != b.length) {
            return 0.0;
        }
        double dot = 0.0;
        double normA = 0.0;
        double normB = 0.0;
        for (int i = 0; i < a.length; i++) {
            dot += a[i] * b[i];
            normA += a[i] * a[i];
            normB += b[i] * b[i];
        }
        double denom = Math.sqrt(normA) * Math.sqrt(normB);
        return denom == 0.0 ? 0.0 : dot / denom;
    }
}
