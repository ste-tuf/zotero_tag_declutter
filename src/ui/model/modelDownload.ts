/**
 * How to download the meaning model once: the Hugging Face page, the files
 * `checkModelDir` needs for a precision, and a `git clone` that fetches only
 * the ONNX file for that precision (the repository holds several large ones).
 */
import type { EmbeddingConfig } from "../../backend/zotero/createBackend";

export const DEFAULT_MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";

const ONNX: Record<EmbeddingConfig["dtype"], string> = {
  q8: "onnx/model_quantized.onnx",
  fp16: "onnx/model_fp16.onnx",
  fp32: "onnx/model.onnx",
};

export interface ModelDownload {
  /** The model's page on Hugging Face. */
  page: string;
  /** Files to put in the model folder, with a direct download link each. */
  files: { path: string; url: string }[];
  /** Shell commands: clone without large files, then pull the one needed. */
  commands: string;
  /** The folder `git clone` creates. */
  folder: string;
}

export function modelDownload(
  dtype: EmbeddingConfig["dtype"],
  model = DEFAULT_MODEL,
): ModelDownload {
  const page = `https://huggingface.co/${model}`;
  const folder = model.split("/").pop()!;
  const paths = [
    "config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    ONNX[dtype],
  ];
  return {
    page,
    folder,
    files: paths.map((path) => ({
      path,
      url: `${page}/resolve/main/${path}?download=true`,
    })),
    commands: [
      `GIT_LFS_SKIP_SMUDGE=1 git clone ${page}`,
      `cd ${folder}`,
      `git lfs pull --include "${ONNX[dtype]}"`,
    ].join("\n"),
  };
}
