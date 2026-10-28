// src/utils/aioformatter/custom.js
// VERBATIM port of AIOStreams packages/core/src/formatters/custom.ts
// (Task 382 formatter engine replacement — same-to-same with the reference).
import { BaseFormatter } from './base.js';

export class CustomFormatter extends BaseFormatter {
  constructor(nameTemplate, descriptionTemplate, ctx) {
    super(
      {
        name: nameTemplate,
        description: descriptionTemplate,
      },
      ctx
    );
  }

  static fromConfig(config, ctx) {
    return new CustomFormatter(config.name, config.description, ctx);
  }

  updateTemplate(nameTemplate, descriptionTemplate) {
    this.config = {
      name: nameTemplate,
      description: descriptionTemplate,
    };
  }

  getTemplate() {
    return this.config;
  }
}
