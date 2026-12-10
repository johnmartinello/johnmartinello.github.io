---
layout: post
title: "Fine-tuning a model to be the user"
date: 2025-08-28 11:47:00 -0300
tags: fine-tuning qlora qwen openassistant
---

## The idea

Most chat fine-tunes teach a model to be the assistant: a person asks, the model answers. I wanted the opposite. Take a normal model and train it to write the human side of the conversation, the turn that asks, pushes back, or changes the subject.

## How I trained it

The base model is [Qwen2.5-7B](https://huggingface.co/Qwen/Qwen2.5-7B). The data is [OpenAssistant Conversations (OASST1)](https://huggingface.co/datasets/OpenAssistant/oasst1). I kept the original roles and set the training target to the prompter turn, so the assistant message is context and the human message is what the model has to produce.

A full fine-tune of a 7B model does not fit on my GPU, so I used QLoRA: 4-bit weights, and a small set of adapter parameters on top. I only ran about 0.2 epoch, roughly 8 hours on a 3060 Ti with 8GB. Not a full training run. Enough to see whether the loss moved and whether the chat behavior changed at all.

{% include image.html src="/assets/images/inverted-roles/train_data.png" alt="Eval loss, train loss, and learning rate curves" caption="Eval loss, train loss, and learning rate over the short run." %}

## What it did

Loss went down, both on the training set and on eval. I then opened a chat with an empty first message and no system prompt. It answered like a person: a long question about monads and applicatives in Haskell, then short follow-ups ("I cannot", "Please do try.").

{% include image.html src="/assets/images/inverted-roles/chat_1.png" alt="First chat, a question about monads and two short replies" caption="Empty start. The model opened with a human-style question, then two short replies." %}

It kept the thread going. One side of the chat stayed in the user role, asking for a comparison and then for why monads matter. The other side answered.

{% include image.html src="/assets/images/inverted-roles/chat_2.png" alt="Follow-up asking why monads matter in Haskell" caption="It continued the conversation instead of switching back to answering." %}

It was not stable. On the next exchange it slipped and wrote a long assistant-style explanation of monads, side effects, and `>>=`. The turn after that was human again: a short "do you have any other questions?", then a thank-you and another question.

{% include image.html src="/assets/images/inverted-roles/chat_3.png" alt="A long assistant-style explanation of monads" caption="One turn fell back into assistant voice." %}

{% include image.html src="/assets/images/inverted-roles/chat_4.png" alt="A short human follow-up after the assistant-style turn" caption="The following turn was a human reply again." %}

So a fraction of an epoch was enough to bias the model toward the user role, and not enough to keep it there. A full epoch would be the obvious next try.

## Repository

The processing scripts, the QLoRA training script, and the small Gradio chat are in [llm-invertedRoles-finetune](https://github.com/johnmartinello/llm-invertedRoles-finetune).
