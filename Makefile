.PHONY: help fmt vet test build run dev-up dev-down

CORE_DIR := services/core
COMPOSE  := docker compose -f infra/docker/docker-compose.dev.yml --env-file infra/docker/.env

help:
	@echo "targets: fmt vet test build run dev-up dev-down"

fmt:
	cd $(CORE_DIR) && gofmt -l -w .

vet:
	cd $(CORE_DIR) && go vet ./...

test:
	@cd $(CORE_DIR) && test -z "$$(gofmt -l .)" || (echo "gofmt needed: run make fmt" && exit 1)
	cd $(CORE_DIR) && go vet ./...
	cd $(CORE_DIR) && go test -race -count=1 ./...

build:
	cd $(CORE_DIR) && go build -o ../../bin/core ./cmd/core

run:
	cd $(CORE_DIR) && go run ./cmd/core

dev-up:
	@test -f infra/docker/.env || (echo "copy infra/docker/.env.example to infra/docker/.env first" && exit 1)
	$(COMPOSE) up -d

dev-down:
	$(COMPOSE) down
