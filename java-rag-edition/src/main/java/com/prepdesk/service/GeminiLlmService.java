package com.prepdesk.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

@Service
public class GeminiLlmService {

    private static final Set<Integer> RETRYABLE_STATUS_CODES = Set.of(429, 500, 502, 503, 504);
    private static final int MAX_RETRIES_PER_MODEL = 2;
    private static final long[] BACKOFF_MS = { 600L, 1400L };

    private final ObjectMapper mapper = new ObjectMapper();
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(15))
            .build();

    @Value("${gemini.api.key:}")
    private String apiKey;

    @Value("${gemini.model.text:gemini-3.5-flash-lite}")
    private String textModel;

    @Value("${gemini.model.fallback:gemini-helium}")
    private String fallbackModel;

    @Value("${gemini.model.embedding:gemini-embedding-2}")
    private String embeddingModel;

    public static class GeminiServiceException extends RuntimeException {
        private final int statusCode;

        public GeminiServiceException(int statusCode, String message) {
            super(message);
            this.statusCode = statusCode;
        }

        public int getStatusCode() {
            return statusCode;
        }
    }

    private void ensureApiKey() {
        if (apiKey == null || apiKey.isBlank()) {
            throw new GeminiServiceException(
                    401,
                    "GEMINI_API_KEY environment variable is not set. Export GEMINI_API_KEY before starting the server.");
        }
    }

    private List<String> getCandidateModels() {
        List<String> models = new ArrayList<>();
        if (textModel != null && !textModel.isBlank()) {
            models.add(textModel.trim());
        }
        if (fallbackModel != null && !fallbackModel.isBlank() && !models.contains(fallbackModel.trim())) {
            models.add(fallbackModel.trim());
        }
        if (models.isEmpty()) {
            models.add("gemini-3.5-flash-lite");
        }
        return models;
    }

    private String friendlyErrorMessage(int statusCode, String responseBody, String modelUsed) {
        if (statusCode == 503) {
            return "Gemini (" + modelUsed + ") is temporarily experiencing high demand (503). Please try again in a moment.";
        }
        if (statusCode == 429) {
            return "Gemini rate limit or quota reached (429). Please wait briefly and try again.";
        }
        if (statusCode == 401 || statusCode == 403) {
            return "Gemini API key was rejected (" + statusCode + "). Check your GEMINI_API_KEY environment variable.";
        }
        try {
            JsonNode errNode = mapper.readTree(responseBody).path("error").path("message");
            if (errNode.isTextual() && !errNode.asText().isBlank()) {
                return "Gemini API error (" + statusCode + "): " + errNode.asText();
            }
        } catch (Exception ignored) {
            // Fall through to generic message
        }
        return "Gemini API error (" + statusCode + "). Please try again.";
    }

    private void sleepQuietly(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
        }
    }

    private String extractOutputText(JsonNode root) {
        if (root.has("output_text") && !root.get("output_text").isNull()) {
            String direct = root.get("output_text").asText();
            if (!direct.isBlank()) {
                return direct.trim();
            }
        }
        StringBuilder text = new StringBuilder();
        JsonNode steps = root.path("steps");
        if (steps.isArray()) {
            for (JsonNode step : steps) {
                if ("model_output".equals(step.path("type").asText())) {
                    for (JsonNode content : step.path("content")) {
                        if ("text".equals(content.path("type").asText())) {
                            text.append(content.path("text").asText());
                        }
                    }
                }
            }
        }
        return text.toString().trim();
    }

    private String stripJsonFences(String raw) {
        String trimmed = raw.trim();
        if (trimmed.startsWith("```")) {
            int firstNewline = trimmed.indexOf('\n');
            if (firstNewline > 0) {
                trimmed = trimmed.substring(firstNewline + 1);
            }
            if (trimmed.endsWith("```")) {
                trimmed = trimmed.substring(0, trimmed.length() - 3);
            }
        }
        return trimmed.trim();
    }

    private JsonNode callInteractionsWithRetry(ObjectNode baseBody, String contextLabel) {
        ensureApiKey();
        List<String> models = getCandidateModels();
        int lastStatus = 503;
        String lastMessage = contextLabel + " failed. Please try again.";

        for (String model : models) {
            ObjectNode body = baseBody.deepCopy();
            body.put("model", model);

            for (int attempt = 0; attempt <= MAX_RETRIES_PER_MODEL; attempt++) {
                try {
                    String payload = mapper.writeValueAsString(body);
                    HttpRequest request = HttpRequest.newBuilder()
                            .uri(URI.create("https://generativelanguage.googleapis.com/v1beta/interactions"))
                            .timeout(Duration.ofSeconds(45))
                            .header("Content-Type", "application/json")
                            .header("x-goog-api-key", apiKey)
                            .POST(HttpRequest.BodyPublishers.ofString(payload))
                            .build();

                    HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
                    int status = response.statusCode();

                    if (status < 400) {
                        return mapper.readTree(response.body());
                    }

                    lastStatus = status;
                    lastMessage = friendlyErrorMessage(status, response.body(), model);

                    if (!RETRYABLE_STATUS_CODES.contains(status)) {
                        throw new GeminiServiceException(status, lastMessage);
                    }

                    // For 503 high demand, retry once then move promptly to the fallback model
                    if (status == 503 && attempt >= 1) {
                        break;
                    }
                    if (attempt < MAX_RETRIES_PER_MODEL) {
                        sleepQuietly(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
                    }
                } catch (GeminiServiceException gse) {
                    throw gse;
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new GeminiServiceException(503, "Request interrupted while contacting Gemini.");
                } catch (IOException ioEx) {
                    lastStatus = 504;
                    lastMessage = "Network timeout or connection issue while contacting Gemini (" + model + ").";
                    if (attempt < MAX_RETRIES_PER_MODEL) {
                        sleepQuietly(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
                    }
                }
            }
        }

        throw new GeminiServiceException(lastStatus, lastMessage);
    }

    public String generateText(String systemInstruction, String prompt) {
        ObjectNode body = mapper.createObjectNode();
        body.put("input", prompt);
        body.put("system_instruction", systemInstruction);
        body.put("store", false);

        ObjectNode genCfg = mapper.createObjectNode();
        genCfg.put("thinking_level", "low");
        body.set("generation_config", genCfg);

        JsonNode root = callInteractionsWithRetry(body, "LLM request");
        return extractOutputText(root);
    }

    public JsonNode generateJson(String systemInstruction, String prompt, ObjectNode jsonSchema) {
        ObjectNode body = mapper.createObjectNode();
        body.put("input", prompt);
        body.put("system_instruction", systemInstruction);
        body.put("store", false);

        ObjectNode genCfg = mapper.createObjectNode();
        genCfg.put("thinking_level", "low");
        body.set("generation_config", genCfg);

        ObjectNode responseFormat = mapper.createObjectNode();
        responseFormat.put("type", "text");
        responseFormat.put("mime_type", "application/json");
        responseFormat.set("schema", jsonSchema);
        body.set("response_format", responseFormat);

        JsonNode root = callInteractionsWithRetry(body, "Structured JSON LLM request");
        String output = stripJsonFences(extractOutputText(root));
        try {
            return mapper.readTree(output.isBlank() ? "{}" : output);
        } catch (Exception ex) {
            throw new GeminiServiceException(502, "Gemini returned invalid JSON. Please try again.");
        }
    }

    public double[] embedText(String text) {
        ensureApiKey();
        ObjectNode body = mapper.createObjectNode();
        ObjectNode content = mapper.createObjectNode();
        ArrayNode parts = mapper.createArrayNode();
        parts.add(mapper.createObjectNode().put("text", text.length() > 8000 ? text.substring(0, 8000) : text));
        content.set("parts", parts);
        body.set("content", content);

        String url = "https://generativelanguage.googleapis.com/v1beta/models/"
                + embeddingModel + ":embedContent";

        int lastStatus = 503;
        String lastMessage = "Embedding generation failed. Please try again.";

        for (int attempt = 0; attempt <= MAX_RETRIES_PER_MODEL; attempt++) {
            try {
                HttpRequest request = HttpRequest.newBuilder()
                        .uri(URI.create(url))
                        .timeout(Duration.ofSeconds(30))
                        .header("Content-Type", "application/json")
                        .header("x-goog-api-key", apiKey)
                        .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body)))
                        .build();

                HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
                int status = response.statusCode();

                if (status < 400) {
                    JsonNode values = mapper.readTree(response.body()).path("embedding").path("values");
                    double[] vec = new double[values.size()];
                    for (int i = 0; i < values.size(); i++) {
                        vec[i] = values.get(i).asDouble();
                    }
                    return vec;
                }

                lastStatus = status;
                lastMessage = friendlyErrorMessage(status, response.body(), embeddingModel);
                if (!RETRYABLE_STATUS_CODES.contains(status)) {
                    throw new GeminiServiceException(status, lastMessage);
                }
                if (attempt < MAX_RETRIES_PER_MODEL) {
                    sleepQuietly(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
                }
            } catch (GeminiServiceException gse) {
                throw gse;
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                throw new GeminiServiceException(503, "Request interrupted while generating embeddings.");
            } catch (IOException ioEx) {
                lastStatus = 504;
                lastMessage = "Network timeout while generating document embeddings.";
                if (attempt < MAX_RETRIES_PER_MODEL) {
                    sleepQuietly(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
                }
            }
        }

        throw new GeminiServiceException(lastStatus, lastMessage);
    }
}
