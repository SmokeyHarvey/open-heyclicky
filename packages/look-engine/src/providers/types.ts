/// A picture sent with a prompt: a JPEG, base64 without the data: prefix.
/// `mime` names another kind ("image/png") when it is not a JPEG.
export interface PromptImage {
  jpegBase64: string;
  mime?: string;
}

/// What the engine needs from an AI model: one call that answers in JSON
/// (with a picture when there is one), and one that answers in plain text
/// (the scene writer's code). Both return the model's text as it came.
/// Implementations must never log or echo the key.
export interface ModelCaller {
  json(system: string, user: string, image?: PromptImage, signal?: AbortSignal): Promise<string>;
  text(system: string, user: string, signal?: AbortSignal): Promise<string>;
}

/// A picture made from a description, for the stage and for "what it looks
/// like". `caption` is shown under it when given.
export interface PictureResult {
  jpegBase64: string;
  mime?: string;
  caption?: string;
}
export type PictureMaker = (prompt: string, signal?: AbortSignal) => Promise<PictureResult>;

/// A failed model call. `status` is the HTTP status when there was one.
/// The message is for logs, never for a person to read.
export class ModelCallError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = "ModelCallError";
  }
}
