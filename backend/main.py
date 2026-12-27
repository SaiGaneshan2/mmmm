from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from take_prompt import take_prompt

app = FastAPI(title="FactGuard AI Backend")

# Allow requests from the ChatGPT extension content script origins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://chatgpt.com",
        "https://chat.openai.com",
    ],
    allow_methods=["POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


class PromptRequest(BaseModel):
    prompt: str


@app.post("/improve")
def improve_prompt(request: PromptRequest) -> dict[str, str]:
    try:
        received_prompt = take_prompt(request.prompt)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "status": "success",
        "original_prompt": received_prompt,
        "message": "Prompt received successfully",
    }
