declare module '*/vendor/fastmcp/fastmcp.mjs' {
  type IncomingMessage = import('node:http').IncomingMessage;

  export function jsonSchemaAdapter(schema: object): {readonly '~standard': object};

  export class FastMCP {
    constructor(options: {
      name: string;
      version: string;
      logger?: Pick<Console, 'debug' | 'info' | 'warn' | 'error' | 'log'>;
      authenticate?: (request: IncomingMessage) => Promise<Record<string, unknown> | null | undefined>;
    });
    addTool<Params>(tool: {
      name: string;
      description?: string;
      parameters?: {readonly '~standard': object};
      execute: (params: Params) => Promise<{content: {type: 'text'; text: string}[]; isError?: boolean}>;
    }): void;
    getApp(): {
      get(route: string, handler: (context: {req: {raw: Request}}) => Response | Promise<Response>): unknown;
    };
    start(options: {transportType: 'stdio'} | {
      transportType: 'httpStream';
      httpStream: {port: number; host: string; endpoint: `/${string}`; stateless: boolean; sseEndpoint?: null; enableJsonResponse?: boolean};
    }): Promise<void>;
    stop(): Promise<void>;
  }
}
