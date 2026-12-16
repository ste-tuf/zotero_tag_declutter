/** Messages between the plugin and the embedding worker. */

export type ToWorker =
  | {
      type: "init";
      /** Name transformers.js uses for the model folder. */
      modelName: string;
      /** "q8" -> onnx/model_quantized.onnx, "fp32" -> onnx/model.onnx */
      dtype: "q8" | "fp32" | "fp16";
      /** URL prefix of the bundled onnxruntime files (chrome://...). */
      ortBaseURL: string;
    }
  | { type: "embed"; id: number; texts: string[] }
  | { type: "file"; reqId: number; ok: true; buffer: ArrayBuffer }
  | { type: "file"; reqId: number; ok: false; error: string };

export type FromWorker =
  | { type: "ready"; dimension: number }
  | { type: "vectors"; id: number; dim: number; data: Float32Array }
  | { type: "error"; id?: number; message: string }
  /** The worker asks the plugin to read a model file (path relative to the model folder). */
  | { type: "readFile"; reqId: number; path: string };

/** Virtual folder transformers.js sees; requests under it are model files. */
export const VIRTUAL_MODEL_ROOT = "/__tag_declutter_models__/";
