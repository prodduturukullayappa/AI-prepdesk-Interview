# PrepDesk — Java Spring Boot + RAG + HTML/CSS/JS Edition

A standalone Java 21 + Spring Boot version of **PrepDesk** matching the full live preview design, images, and workflows:

- **Overview Studio**: Hero split with workspace visual, 3-step readiness strip, Workspace Snapshot, and recent interview sessions with quick Remove controls.
- **Project Document Q&A (RAG)**: Upload `.doc`, `.docx`, `.pdf`, `.rtf`, `.txt`, `.md` — or paste text / load a sample brief. Chunks are embedded with `gemini-embedding-2` and retrieved by cosine similarity with citations. Includes category filter/search and **Practice Answer Evaluation**.
- **Resume Profile**: Drag-and-drop upload or paste text. Extracts structured summary, skills, experience with highlights, project cards with impact, education, and interview focus areas.
- **Video Resume Interview Agent**: Choose **Elena Vance** or **Marcus Reid**, Target Role, Depth, and optional RAG Project Doc. Uses a dark video stage with mirrored webcam preview, live speech synthesis + mic dictation, **animated top-to-bottom Resume Plan scan** (`Introduction → Skills → Projects → Experience → Education & Remaining → Project Doc`), **Next section →** steering, full debrief report, and **Past Interview Debriefs** with **Remove** and **Clear All** controls.
- **AI Assistant Drawer**: Context-aware slide-over assistant using your resume, RAG project docs, and latest debrief.
- **Automatic Retry & Model Fallback**: Retries transient `429`/`500`/`502`/`503`/`504` errors with backoff and falls back automatically from `gemini-3.5-flash-lite` to `gemini-helium`.

## Prerequisites

- **Java 21+**
- **Maven 3.9+**
- A Gemini API key (`GEMINI_API_KEY`)

## Run Locally

```bash
cd java-rag-edition
export GEMINI_API_KEY="your_api_key_here"
mvn spring-boot:run
```

Optional model overrides:

```bash
export GEMINI_MODEL_TEXT="gemini-3.5-flash-lite"
export GEMINI_MODEL_FALLBACK="gemini-helium"
```

Then open **http://localhost:8080** in your browser.
