---
layout: post
title: "Reproducing three NeurIPS papers"
date: 2026-12-10 13:54:00 -0300
tags: neurips reproduction machine-learning
---

## The hackathon

I have been working through the [NeurIPS 2026 ML Intern Reproductions](https://huggingface.co/Neurips-2026-MLIntern-Repro) hackathon. The job for each paper is narrow: take the authors' pinned code and the protocol they actually stated, and check the central table or figure. Every config, pinned environment, run log (including the failed attempts), and test stays in the repo. Where it made sense, I also built a small interactive explainer next to the reproduction.

Three papers are in the repo so far. Two of them are submitted. One is still waiting on a GPU run.

## Diversity Curves

[Diversity Curves for Graph Representation Learning](https://arxiv.org/abs/2605.06466) (`arXiv:2605.06466`). The claim I checked is Table 1 and Table S.1: silhouette scores on 240 synthetic graphs (ER, RP, SBM, and RG, with n from 10 to 29).

This one verified. In Docker the reproduced Table 1 matched the paper to three decimals on all 8 rows, and 10 out of 10 regenerated datasets passed. It is submitted, with a [reproduction space](https://huggingface.co/spaces/johnlmao/neurips26-repro-2605-06466) and an [interactive explainer](https://huggingface.co/spaces/johnlmao/neurips26-explainer-2605-06466).

## ACC++

[Finding Interpretable Prompt-Specific Circuits in Language Models](https://arxiv.org/abs/2602.13483) (`arXiv:2602.13483`), the ACC++ paper. The target is Table 1 across 8 task/model settings, plus the reference-circuit precision, recall, and F1 in Appendix E.

The protocol is written down, the Modal runner is pinned, and the unit tests are in place. The actual cloud GPU run has not happened yet, so this one is still pending. No space is published for it.

## Geometric grokking

[The Geometric Inductive Bias of Grokking](https://arxiv.org/abs/2603.05228) (`arXiv:2603.05228`). The target is Table 3 and Figure 2: peak test accuracy, and how many seeds reach 100%, for a uniform-attention ablation on addition in the cyclic group of order 113, over 10 seeds and 20k epochs.

This one also verified. I ran 249 jobs in Docker on an RTX 1000 Ada, and the C1, C2, C4, and P7 checks all passed. It is submitted, with a [reproduction space](https://huggingface.co/spaces/johnlmao/neurips26-repro-2603-05228), an [interactive explainer](https://huggingface.co/spaces/johnlmao/neurips26-explainer-2603-05228), and the training curves published alongside them. I entered it for Best Explainer and Open Artifact.

## Repository

Protocols, configs, logs, and the explainer source are in [neurips](https://github.com/johnmartinello/neurips).
