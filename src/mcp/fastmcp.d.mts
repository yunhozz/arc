declare module '*/vendor/fastmcp/fastmcp.mjs' {
  type IncomingMessage = import('node:http').IncomingMessage;

  export class FastMCP {
    constructor(options: {
      name: string;
      version: `${number}.${number}.${number}`;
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
    start(options: {
      transportType: 'httpStream';
      httpStream: {port: number; host: string; endpoint: `/${string}`; stateless: boolean; sseEndpoint?: null};
    }): Promise<void>;
    stop(): Promise<void>;
  }
}
