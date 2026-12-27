def take_prompt(prompt: str) -> str:
    """Validate, print, and return the received prompt."""
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("Prompt cannot be empty.")

    print("\n--- FactGuard AI: Prompt Received ---", flush=True)
    print(prompt, flush=True)
    print("-------------------------------------\n", flush=True)

    return prompt
