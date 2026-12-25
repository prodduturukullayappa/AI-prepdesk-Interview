package com.prepdesk.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.prepdesk.service.DocumentParserService;
import com.prepdesk.service.GeminiLlmService;
import com.prepdesk.service.RagVectorService;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@RestController
@RequestMapping("/api")
public class ApiController {

    private final DocumentParserService parserService;
    private final RagVectorService ragService;
    private final GeminiLlmService llmService;
    private final ObjectMapper mapper = new ObjectMapper();

    // Simple in-memory doc registry (replace with DB/pgvector in production)
    private final Map<String, Map<String, Object>> docs = new ConcurrentHashMap<>();

    public ApiController(
            DocumentParserService parserService,
            RagVectorService ragService,
            GeminiLlmService llmService) {
        this.parserService = parserService;
        this.ragService = ragService;
        this.llmService = llmService;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("ok", true, "stack", "Java Spring Boot + RAG + HTML/CSS/JS", "docsIndexed", docs.size());
    }

    private Map<String, Object> ingestDocumentText(String rawText, String fileName, String titleOverride) {
        String docId = "doc_" + System.currentTimeMillis();
        String finalTitle = (titleOverride != null && !titleOverride.isBlank()) ? titleOverride : fileName;

        int chunkCount = 0;
        String ragNotice = null;
        try {
            chunkCount = ragService.indexDocument(docId, finalTitle, rawText);
        } catch (GeminiLlmService.GeminiServiceException ex) {
            if (ex.getStatusCode() != 503 && ex.getStatusCode() != 429 && ex.getStatusCode() != 504) {
                throw ex;
            }
            ragNotice = "Embeddings temporarily busy (" + ex.getStatusCode() + "); keyword/full-text context will be used.";
        }

        String sample = rawText.length() > 16000 ? rawText.substring(0, 16000) : rawText;
        ObjectNode schema = mapper.createObjectNode();
        schema.put("type", "object");
        ObjectNode props = mapper.createObjectNode();
        props.set("title", mapper.createObjectNode().put("type", "string"));
        props.set("summary", mapper.createObjectNode().put("type", "string"));
        schema.set("properties", props);
        schema.set("required", mapper.createArrayNode().add("title").add("summary"));

        String summaryText = "Indexed for RAG Q&A.";
        String resolvedTitle = (titleOverride != null && !titleOverride.isBlank()) ? titleOverride : finalTitle;
        try {
            JsonNode meta = llmService.generateJson(
                    "You are a concise technical document analyst.",
                    "Summarize this project document in 2-3 sentences and return a clean title:\n\n" + sample,
                    schema);
            if (titleOverride == null || titleOverride.isBlank()) {
                resolvedTitle = meta.path("title").asText(finalTitle);
            }
            summaryText = meta.path("summary").asText(summaryText);
        } catch (GeminiLlmService.GeminiServiceException ex) {
            if (ex.getStatusCode() != 503 && ex.getStatusCode() != 429 && ex.getStatusCode() != 504) {
                throw ex;
            }
            summaryText = "Document uploaded successfully. AI summary is temporarily unavailable (" + ex.getStatusCode() + ").";
        }

        Map<String, Object> record = new LinkedHashMap<>();
        record.put("id", docId);
        record.put("title", resolvedTitle);
        record.put("fileName", fileName);
        record.put("summary", summaryText);
        record.put("rawText", rawText);
        record.put("wordCount", rawText.trim().split("\\s+").length);
        record.put("chunkCount", chunkCount);
        record.put("uploadedAt", Instant.now().toString());
        if (ragNotice != null) {
            record.put("warning", ragNotice);
        }
        docs.put(docId, record);
        return record;
    }

    @PostMapping(value = "/project/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> uploadProjectDoc(
            @RequestParam("file") MultipartFile file,
            @RequestParam(value = "title", required = false) String titleOverride) throws Exception {

        String rawText = parserService.extractText(file);
        if (rawText.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "No readable text found in document."));
        }
        String fileName = file.getOriginalFilename() == null ? "document.txt" : file.getOriginalFilename();
        return ResponseEntity.ok(ingestDocumentText(rawText, fileName, titleOverride));
    }

    @PostMapping("/project/paste")
    public ResponseEntity<Map<String, Object>> pasteProjectDoc(@RequestBody Map<String, String> body) {
        String text = body.getOrDefault("text", "").trim();
        String title = body.getOrDefault("title", "Project Specification").trim();
        if (text.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Document text is required."));
        }
        return ResponseEntity.ok(ingestDocumentText(text, title + ".txt", title));
    }

    @DeleteMapping("/project/{docId}")
    public Map<String, Object> deleteProjectDoc(@PathVariable String docId) {
        docs.remove(docId);
        ragService.removeDocument(docId);
        return Map.of("deleted", true, "id", docId);
    }

    @PostMapping("/project/ask")
    public ResponseEntity<Map<String, Object>> askProjectDoc(@RequestBody Map<String, String> body) {
        String docId = body.getOrDefault("docId", "");
        String question = body.getOrDefault("question", "").trim();
        String fallbackText = body.getOrDefault("rawText", "");
        if (question.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Question is required."));
        }

        List<RagVectorService.ScoredChunk> topChunks = List.of();
        try {
            if (!docs.isEmpty()) {
                topChunks = ragService.retrieveTopK(docId, question, 4);
            }
        } catch (GeminiLlmService.GeminiServiceException ex) {
            // Fall back to raw document text if embedding service is temporarily busy
            topChunks = List.of();
        }

        String ragContext = topChunks.isEmpty()
                ? String.valueOf(docs.getOrDefault(docId, Map.of()).getOrDefault("rawText", fallbackText))
                : ragService.formatContextForPrompt(topChunks);

        if (ragContext.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Please upload or select a project document first."));
        }
        if (ragContext.length() > 28000) {
            ragContext = ragContext.substring(0, 28000);
        }

        ObjectNode schema = mapper.createObjectNode();
        schema.put("type", "object");
        ObjectNode props = mapper.createObjectNode();
        props.set("answer", mapper.createObjectNode().put("type", "string"));
        props.set("category", mapper.createObjectNode().put("type", "string"));
        props.set("difficulty", mapper.createObjectNode().put("type", "string"));
        props.set("citation", mapper.createObjectNode().put("type", "string"));
        schema.set("properties", props);
        schema.set("required", mapper.createArrayNode().add("answer").add("category").add("difficulty").add("citation"));

        JsonNode result = llmService.generateJson(
                "Answer accurately using ONLY the retrieved project context. Provide a crisp citation (section or chunk reference). category must be one of Architecture, Product, Technical, Behavioral, Custom. difficulty must be one of Core, Deep Dive, Executive.",
                "PROJECT CONTEXT:\n" + ragContext + "\n\nQUESTION: " + question,
                schema);

        List<Map<String, Object>> sources = topChunks.stream()
                .map(sc -> Map.<String, Object>of(
                        "docTitle", sc.chunk().docTitle(),
                        "chunkIndex", sc.chunk().chunkIndex(),
                        "score", Math.round(sc.score() * 100.0) / 100.0,
                        "snippet", sc.chunk().text().length() > 180
                                ? sc.chunk().text().substring(0, 180) + "..."
                                : sc.chunk().text()))
                .toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("question", question);
        out.put("answer", result.path("answer").asText(""));
        out.put("category", result.path("category").asText("Custom"));
        out.put("difficulty", result.path("difficulty").asText("Core"));
        out.put("citation", result.path("citation").asText(sources.isEmpty() ? "Document context" : "RAG Top-" + sources.size() + " chunks"));
        out.put("sources", sources);
        return ResponseEntity.ok(out);
    }

    @PostMapping("/project/generate-qa")
    public ResponseEntity<JsonNode> generateQa(@RequestBody Map<String, Object> body) {
        String docId = String.valueOf(body.getOrDefault("docId", ""));
        String fallbackText = String.valueOf(body.getOrDefault("rawText", ""));
        int count = Math.min(Math.max(Integer.parseInt(String.valueOf(body.getOrDefault("count", "6"))), 3), 10);
        Map<String, Object> doc = docs.get(docId);
        String docText = doc != null ? String.valueOf(doc.getOrDefault("rawText", "")) : fallbackText;
        if (docText.isBlank()) {
            ObjectNode err = mapper.createObjectNode().put("error", "Document not found. Upload it first.");
            return ResponseEntity.badRequest().body(err);
        }

        String sample = docText.length() > 24000 ? docText.substring(0, 24000) : docText;

        ObjectNode schema = mapper.createObjectNode();
        schema.put("type", "object");
        ObjectNode itemProps = mapper.createObjectNode();
        itemProps.set("question", mapper.createObjectNode().put("type", "string"));
        itemProps.set("answer", mapper.createObjectNode().put("type", "string"));
        itemProps.set("category", mapper.createObjectNode().put("type", "string"));
        itemProps.set("difficulty", mapper.createObjectNode().put("type", "string"));
        itemProps.set("citation", mapper.createObjectNode().put("type", "string"));
        ObjectNode item = mapper.createObjectNode();
        item.put("type", "object");
        item.set("properties", itemProps);
        item.set("required", mapper.createArrayNode().add("question").add("answer").add("category").add("difficulty").add("citation"));
        ObjectNode itemsArr = mapper.createObjectNode();
        itemsArr.put("type", "array");
        itemsArr.set("items", item);
        ObjectNode props = mapper.createObjectNode();
        props.set("items", itemsArr);
        schema.set("properties", props);
        schema.set("required", mapper.createArrayNode().add("items"));

        JsonNode result = llmService.generateJson(
                "You are a principal engineering interviewer. Generate Q&A strictly grounded in the document. category must be one of Architecture, Product, Technical, Behavioral. difficulty must be one of Core, Deep Dive, Executive.",
                "Generate " + count + " realistic interview Q&A pairs from this document with exact citations:\n\n" + sample,
                schema);

        return ResponseEntity.ok(result);
    }

    @PostMapping("/project/evaluate-answer")
    public ResponseEntity<JsonNode> evaluateAnswer(@RequestBody Map<String, String> body) {
        String question = body.getOrDefault("question", "").trim();
        String expectedAnswer = body.getOrDefault("expectedAnswer", "").trim();
        String userAnswer = body.getOrDefault("userAnswer", "").trim();
        if (question.isBlank() || userAnswer.isBlank()) {
            return ResponseEntity.badRequest().body(mapper.createObjectNode().put("error", "Question and draft answer are required."));
        }

        ObjectNode schema = mapper.createObjectNode();
        schema.put("type", "object");
        ObjectNode props = mapper.createObjectNode();
        props.set("verdict", mapper.createObjectNode().put("type", "string"));
        props.set("strengths", mapper.createObjectNode().put("type", "array").set("items", mapper.createObjectNode().put("type", "string")));
        props.set("improvements", mapper.createObjectNode().put("type", "array").set("items", mapper.createObjectNode().put("type", "string")));
        props.set("suggestedAnswer", mapper.createObjectNode().put("type", "string"));
        schema.set("properties", props);
        schema.set("required", mapper.createArrayNode().add("verdict").add("strengths").add("improvements").add("suggestedAnswer"));

        JsonNode result = llmService.generateJson(
                "You are an honest, constructive principal interview coach. Evaluate the candidate's draft answer against the grounded reference answer.",
                "Question: " + question + "\n\nReference Answer: " + expectedAnswer + "\n\nCandidate Draft: " + userAnswer,
                schema);

        return ResponseEntity.ok(result);
    }

    private ResponseEntity<JsonNode> parseResumeText(String rawText, String fileName) {
        ObjectNode schema = mapper.createObjectNode();
        schema.put("type", "object");
        ObjectNode props = mapper.createObjectNode();
        props.set("candidateName", mapper.createObjectNode().put("type", "string"));
        props.set("headline", mapper.createObjectNode().put("type", "string"));
        props.set("email", mapper.createObjectNode().put("type", "string"));
        props.set("location", mapper.createObjectNode().put("type", "string"));
        props.set("summary", mapper.createObjectNode().put("type", "string"));
        props.set("skills", mapper.createObjectNode().put("type", "array").set("items", mapper.createObjectNode().put("type", "string")));
        props.set("education", mapper.createObjectNode().put("type", "array").set("items", mapper.createObjectNode().put("type", "string")));
        props.set("interviewFocusAreas", mapper.createObjectNode().put("type", "array").set("items", mapper.createObjectNode().put("type", "string")));

        ObjectNode expProps = mapper.createObjectNode();
        expProps.set("role", mapper.createObjectNode().put("type", "string"));
        expProps.set("company", mapper.createObjectNode().put("type", "string"));
        expProps.set("period", mapper.createObjectNode().put("type", "string"));
        expProps.set("highlights", mapper.createObjectNode().put("type", "array").set("items", mapper.createObjectNode().put("type", "string")));
        ObjectNode expItem = mapper.createObjectNode();
        expItem.put("type", "object");
        expItem.set("properties", expProps);
        expItem.set("required", mapper.createArrayNode().add("role").add("company").add("period").add("highlights"));
        props.set("experience", mapper.createObjectNode().put("type", "array").set("items", expItem));

        ObjectNode projProps = mapper.createObjectNode();
        projProps.set("name", mapper.createObjectNode().put("type", "string"));
        projProps.set("description", mapper.createObjectNode().put("type", "string"));
        projProps.set("impact", mapper.createObjectNode().put("type", "string"));
        ObjectNode projItem = mapper.createObjectNode();
        projItem.put("type", "object");
        projItem.set("properties", projProps);
        projItem.set("required", mapper.createArrayNode().add("name").add("description").add("impact"));
        props.set("projects", mapper.createObjectNode().put("type", "array").set("items", projItem));

        schema.set("properties", props);
        schema.set("required", mapper.createArrayNode()
                .add("candidateName").add("headline").add("summary")
                .add("skills").add("projects").add("experience").add("education").add("interviewFocusAreas"));

        String sample = rawText.length() > 35000 ? rawText.substring(0, 35000) : rawText;
        ObjectNode out;
        try {
            JsonNode parsed = llmService.generateJson(
                    "You are an expert technical recruiter. Extract resume details accurately from start to bottom without inventing facts.",
                    "Parse this resume completely:\n\n" + sample,
                    schema);
            out = (ObjectNode) parsed.deepCopy();
        } catch (GeminiLlmService.GeminiServiceException ex) {
            if (ex.getStatusCode() != 503 && ex.getStatusCode() != 429 && ex.getStatusCode() != 504) {
                throw ex;
            }
            String firstLine = Arrays.stream(rawText.split("\\r?\\n"))
                    .map(String::trim)
                    .filter(s -> !s.isEmpty() && s.length() <= 60)
                    .findFirst()
                    .orElse("Candidate");
            out = mapper.createObjectNode();
            out.put("candidateName", firstLine);
            out.put("headline", "Software Engineer");
            out.put("email", "");
            out.put("location", "");
            out.put("summary", "Resume text extracted successfully. Structured AI breakdown was temporarily unavailable because Gemini is experiencing high demand—you can still start your interview right away.");
            out.set("skills", mapper.createArrayNode());
            out.set("projects", mapper.createArrayNode());
            out.set("experience", mapper.createArrayNode());
            out.set("education", mapper.createArrayNode());
            out.set("interviewFocusAreas", mapper.createArrayNode());
            out.put("warning", ex.getMessage());
        }

        out.put("id", "res_" + System.currentTimeMillis());
        out.put("fileName", fileName);
        out.put("rawText", rawText);
        out.put("uploadedAt", Instant.now().toString());
        return ResponseEntity.ok(out);
    }

    @PostMapping(value = "/resume/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<JsonNode> uploadResume(@RequestParam("file") MultipartFile file) throws Exception {
        String rawText = parserService.extractText(file);
        if (rawText.isBlank()) {
            return ResponseEntity.badRequest().body(mapper.createObjectNode().put("error", "No readable text found in resume."));
        }
        String fileName = file.getOriginalFilename() == null ? "resume" : file.getOriginalFilename();
        return parseResumeText(rawText, fileName);
    }

    @PostMapping("/resume/paste")
    public ResponseEntity<JsonNode> pasteResume(@RequestBody Map<String, String> body) {
        String text = body.getOrDefault("text", "").trim();
        if (text.isBlank()) {
            return ResponseEntity.badRequest().body(mapper.createObjectNode().put("error", "Resume text is required."));
        }
        return parseResumeText(text, "pasted-resume.txt");
    }

    @PostMapping("/interview/turn")
    public Map<String, Object> interviewTurn(@RequestBody Map<String, Object> body) {
        String personaName = String.valueOf(body.getOrDefault("personaName", "Elena Vance"));
        String personaTitle = String.valueOf(body.getOrDefault("personaTitle", "Principal Engineering Lead"));
        String targetRole = String.valueOf(body.getOrDefault("targetRole", "Software Engineer"));
        String difficulty = String.valueOf(body.getOrDefault("difficulty", "Senior"));
        String resumeText = String.valueOf(body.getOrDefault("resumeText", ""));
        String resumePlan = String.valueOf(body.getOrDefault("resumePlan", ""));
        String focusSectionLabel = String.valueOf(body.getOrDefault("focusSectionLabel", ""));
        String userMessage = String.valueOf(body.getOrDefault("userMessage", "")).trim();
        String history = String.valueOf(body.getOrDefault("history", ""));
        String docId = String.valueOf(body.getOrDefault("docId", ""));
        String docTextFallback = String.valueOf(body.getOrDefault("projectDocText", ""));

        String ragContext = "";
        if (!docId.isBlank() && !docs.isEmpty()) {
            try {
                ragContext = ragService.formatContextForPrompt(
                        ragService.retrieveTopK(docId, userMessage.isBlank() ? targetRole : userMessage, 3));
            } catch (Exception ignored) {
                ragContext = "";
            }
        }
        if (ragContext.isBlank() && !docTextFallback.isBlank()) {
            ragContext = docTextFallback.length() > 12000 ? docTextFallback.substring(0, 12000) : docTextFallback;
        }

        String system = """
                You are %s, %s, conducting a realistic %s-level video interview for %s.
                Mandatory interview sequence:
                1. On turn 1, FIRST confirm you have read through the candidate's entire resume from start to bottom (briefly mentioning a couple of highlights across skills, projects, experience, and education).
                2. Question 1 MUST ask the candidate to introduce themselves first.
                3. After the introduction, walk sequentially through:
                   - Skills & technical stack from the resume
                   - Projects from the resume
                   - Experience / roles
                   - Education & remaining resume details
                   - Attached project document (if provided)
                4. Stay warm, incisive, and written for natural speech (no markdown, no asterisks, no bullet lists).

                %s
                CANDIDATE FULL RESUME (start to bottom):
                %s
                %s
                """.formatted(
                personaName,
                personaTitle,
                difficulty,
                targetRole,
                resumePlan.isBlank() ? "" : "ORDERED INTERVIEW PLAN:\n" + resumePlan + "\n",
                resumeText.isBlank() ? "No resume provided yet. Ask them to introduce themselves." :
                        (resumeText.length() > 40000 ? resumeText.substring(0, 40000) : resumeText),
                ragContext.isBlank() ? "" : "\nATTACHED PROJECT DOCUMENT CONTEXT (RAG):\n" + ragContext);

        String prompt;
        if (userMessage.isBlank()) {
            prompt = "You are opening the live video interview for " + targetRole
                    + ". First confirm you read the candidate's entire resume from start to bottom, then ask them to introduce themselves as your first question. Keep it warm and concise (3-5 spoken sentences).";
        } else {
            String transition = focusSectionLabel.isBlank()
                    ? "Continue progressing sequentially: Introduction -> Skills -> Projects -> Experience -> Education & remaining details -> Project Doc."
                    : "Now transition smoothly to this section next: \"" + focusSectionLabel + "\".";
            prompt = "Conversation so far:\n" + history + "\n\nCandidate just said:\n" + userMessage
                    + "\n\n" + transition + " Respond in 2-4 crisp spoken sentences with one sharp follow-up question.";
        }

        String reply = llmService.generateText(system, prompt);
        return Map.of("text", reply);
    }

    @PostMapping("/interview/report")
    public JsonNode interviewReport(@RequestBody Map<String, Object> body) {
        String personaName = String.valueOf(body.getOrDefault("personaName", "Elena Vance"));
        String targetRole = String.valueOf(body.getOrDefault("targetRole", "Software Engineer"));
        String durationSeconds = String.valueOf(body.getOrDefault("durationSeconds", "0"));
        String resumeText = String.valueOf(body.getOrDefault("resumeText", ""));
        String transcript = String.valueOf(body.getOrDefault("transcript", ""));

        ObjectNode schema = mapper.createObjectNode();
        schema.put("type", "object");
        ObjectNode props = mapper.createObjectNode();
        props.set("overallSummary", mapper.createObjectNode().put("type", "string"));
        props.set("strengths", mapper.createObjectNode().put("type", "array").set("items", mapper.createObjectNode().put("type", "string")));
        props.set("improvements", mapper.createObjectNode().put("type", "array").set("items", mapper.createObjectNode().put("type", "string")));
        props.set("technicalDepthNote", mapper.createObjectNode().put("type", "string"));
        props.set("communicationNote", mapper.createObjectNode().put("type", "string"));
        props.set("nextSteps", mapper.createObjectNode().put("type", "array").set("items", mapper.createObjectNode().put("type", "string")));

        ObjectNode qNoteProps = mapper.createObjectNode();
        qNoteProps.set("question", mapper.createObjectNode().put("type", "string"));
        qNoteProps.set("assessment", mapper.createObjectNode().put("type", "string"));
        qNoteProps.set("betterAnswer", mapper.createObjectNode().put("type", "string"));
        ObjectNode qNote = mapper.createObjectNode();
        qNote.put("type", "object");
        qNote.set("properties", qNoteProps);
        qNote.set("required", mapper.createArrayNode().add("question").add("assessment").add("betterAnswer"));
        props.set("questionNotes", mapper.createObjectNode().put("type", "array").set("items", qNote));

        schema.set("properties", props);
        schema.set("required", mapper.createArrayNode()
                .add("overallSummary").add("strengths").add("improvements")
                .add("technicalDepthNote").add("communicationNote").add("questionNotes").add("nextSteps"));

        String prompt = "Interviewer: " + personaName + "\nTarget Role: " + targetRole
                + "\nDuration: " + durationSeconds + " seconds\n\nResume Context:\n"
                + (resumeText.length() > 14000 ? resumeText.substring(0, 14000) : resumeText)
                + "\n\nTranscript:\n" + (transcript.length() > 30000 ? transcript.substring(0, 30000) : transcript);

        JsonNode report = llmService.generateJson(
                "You are an executive hiring committee coach. Be fair, specific, and grounded strictly in details from the transcript.",
                prompt,
                schema);

        ObjectNode out = (ObjectNode) report.deepCopy();
        out.put("id", "rep_" + System.currentTimeMillis());
        out.put("personaName", personaName);
        out.put("targetRole", targetRole);
        out.put("durationSeconds", Integer.parseInt(durationSeconds.replaceAll("[^0-9]", "").isEmpty() ? "0" : durationSeconds.replaceAll("[^0-9]", "")));
        out.put("createdAt", Instant.now().toString());
        return out;
    }

    @PostMapping("/assistant/chat")
    public Map<String, Object> assistantChat(@RequestBody Map<String, String> body) {
        String message = body.getOrDefault("message", "").trim();
        String resumeText = body.getOrDefault("resumeText", "");
        String docId = body.getOrDefault("docId", "");
        String activeTab = body.getOrDefault("activeTab", "overview");
        String latestReportSummary = body.getOrDefault("latestReportSummary", "");
        String history = body.getOrDefault("history", "");

        String ragContext = "";
        if (!message.isBlank() && !docs.isEmpty()) {
            try {
                ragContext = ragService.formatContextForPrompt(ragService.retrieveTopK(docId, message, 3));
            } catch (Exception ignored) {
                ragContext = "";
            }
        }

        String system = "You are PrepDesk's AI Career & Project Assistant. Be concise, well-structured, practical, and grounded in the candidate's materials.\nActive Tab: " + activeTab + "\n\n"
                + (resumeText.isBlank() ? "" : "RESUME:\n" + (resumeText.length() > 16000 ? resumeText.substring(0, 16000) : resumeText) + "\n\n")
                + (ragContext.isBlank() ? "" : "RAG DOCUMENT CONTEXT:\n" + ragContext + "\n\n")
                + (latestReportSummary.isBlank() ? "" : "LATEST INTERVIEW DEBRIEF:\n" + latestReportSummary);

        String input = history.isBlank() ? message : history + "\n\nUser: " + message;
        String reply = llmService.generateText(system, input);
        return Map.of("reply", reply);
    }
}
