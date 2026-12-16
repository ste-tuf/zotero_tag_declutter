/* Embedding model for Similar Tags (meaning). See docs/backend.md. */
pref("embedding.backend", "none"); // "none" | "transformers" | "http"
pref("embedding.modelDir", "");
pref("embedding.modelId", "paraphrase-multilingual-MiniLM-L12-v2");
pref("embedding.dtype", "q8"); // "q8" | "fp32" | "fp16"
pref("embedding.serverURL", "http://127.0.0.1:8765");
