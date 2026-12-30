.DEFAULT_GOAL := help

SHELL := /bin/sh

BASE_URL ?= http://localhost:3000
USER_A_TOKEN ?=
USER_B_TOKEN ?=
SPIKE_MAX_VUS ?= 30
VITE_API_BASE_URL ?= http://localhost:3000
VITE_GOOGLE_CLIENT_ID ?=

.PHONY: help dev down install typecheck test test-e2e check build-images loadtest

help: ## Show available ShareMai tasks
	@printf "ShareMai v2 — Available Make Targets\n"
	@printf "====================================\n"
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-14s %s\n", $$1, $$2}' $(MAKEFILE_LIST)
	@printf "\nLoadtest parameters:\n"
	@printf "  make loadtest BASE_URL=https://... USER_A_TOKEN=... USER_B_TOKEN=...\n"

dev: ## Start local Docker Compose dev stack (Postgres, Backend, Frontend)
	docker compose up --build

down: ## Stop and remove local Docker Compose containers
	docker compose down

install: ## Install npm dependencies for backend, frontend, and functions (if present)
	npm --prefix backend install
	npm --prefix frontend install
	@if [ -f functions/file-inspector/package.json ]; then npm --prefix functions/file-inspector install; fi

typecheck: ## Run TypeScript type checks across backend, frontend, and functions
	npm --prefix backend run typecheck
	npm --prefix frontend run typecheck
	@if [ -f functions/file-inspector/package.json ]; then npm --prefix functions/file-inspector run typecheck; fi

test: ## Run unit tests across backend, frontend, and functions
	npm --prefix backend test
	npm --prefix frontend test
	@if [ -f functions/file-inspector/package.json ]; then npm --prefix functions/file-inspector test; fi

test-e2e: ## Run backend end-to-end integration tests (requires running Postgres)
	npm --prefix backend run test:e2e

check: typecheck test ## Run full typecheck and unit test suite

build-images: ## Build production Docker images for backend and frontend
	docker build -t sharemai-backend:local -f backend/Dockerfile backend
	docker build \
		--build-arg VITE_API_BASE_URL=$(VITE_API_BASE_URL) \
		--build-arg VITE_GOOGLE_CLIENT_ID=$(VITE_GOOGLE_CLIENT_ID) \
		-t sharemai-frontend:local \
		-f frontend/Dockerfile \
		frontend

loadtest: ## Run unified k6 load, concurrency, and multiuser test suite
	k6 run \
		-e BASE_URL=$(BASE_URL) \
		-e USER_A_TOKEN=$(USER_A_TOKEN) \
		-e USER_B_TOKEN=$(USER_B_TOKEN) \
		-e SPIKE_MAX_VUS=$(SPIKE_MAX_VUS) \
		loadtest/sharemai.k6.js
