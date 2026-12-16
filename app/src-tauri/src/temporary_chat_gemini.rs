use super::{project, shared_prompt, ChatProtocol, ChatRequest, ChatThinking};
use serde_json::{json, Value};

pub(super) fn endpoint(base: &str, model: &str) -> Result<String, String> {
    let mut url = url::Url::parse(base).map_err(|_| "Invalid Gemini channel URL")?;
    url.path_segments_mut()
        .map_err(|_| "Invalid Gemini channel URL")?
        .clear()
        .extend([
            "v1beta",
            "models",
            &format!("{model}:streamGenerateContent"),
        ]);
    url.set_query(Some("alt=sse"));
    Ok(url.into())
}

pub(super) fn body(request: &ChatRequest, system: String, with_tools: bool) -> Value {
    let mut contents: Vec<_> = request
        .messages
        .iter()
        .map(|message| {
            let role = if message.role == "assistant" {
                "model"
            } else {
                "user"
            };
            json!({"role":role,"parts":[{"text":message.content}]})
        })
        .collect();
    if let Some(context) = &request.context {
        let question = &request.messages.last().expect("validated request").content;
        let mut parts = vec![json!({"text":shared_prompt(context, question)})];
        if let Some(image) = &context.image {
            parts.push(json!({"inlineData":{"mimeType":image.mime,"data":image.base64}}));
        }
        contents.last_mut().expect("validated request")["parts"] = json!(parts);
    }
    let mut payload = json!({"systemInstruction":{"parts":[{"text":system}]},"contents":contents});
    if with_tools {
        payload["tools"] = project::definitions(ChatProtocol::Gemini);
    }
    if let Some(ChatThinking::OpenaiEffort { effort }) = &request.thinking {
        let level = effort.to_ascii_uppercase();
        if matches!(level.as_str(), "MINIMAL" | "LOW" | "MEDIUM" | "HIGH") {
            payload["generationConfig"] = json!({"thinkingConfig":{"thinkingLevel":level}});
        }
    }
    payload
}

pub(super) fn finished(event: &Value, candidate: &Value) -> Result<bool, String> {
    if event["promptFeedback"]["blockReason"]
        .as_str()
        .is_some_and(|reason| reason != "BLOCK_REASON_UNSPECIFIED")
    {
        return Err("Gemini rejected the request content".into());
    }
    match candidate["finishReason"].as_str() {
        None | Some("FINISH_REASON_UNSPECIFIED") => Ok(false),
        Some("STOP" | "MAX_TOKENS") => Ok(true),
        Some("MALFORMED_FUNCTION_CALL" | "UNEXPECTED_TOOL_CALL") => {
            Err("Gemini returned an invalid tool call".into())
        }
        Some(_) => Err("Gemini stopped the response; received text has been preserved".into()),
    }
}
