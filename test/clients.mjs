// node test/clients.mjs [url]: the official MCP clients, current and previous generation.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Client as Client1 } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as Transport1 } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const url = new URL(`${process.argv[2] ?? "http://localhost:8787"}/mcp`);
for (const [label, C, T, options] of [["v2 auto", Client, StreamableHTTPClientTransport, { versionNegotiation: { mode: "auto" } }], ["v2 default", Client, StreamableHTTPClientTransport], ["v1", Client1, Transport1]]) {
  const client = new C({ name: "dasha-test", version: "0" }, options);
  await client.connect(new T(url));
  const { tools } = await client.listTools();
  const r = await client.callTool({ name: "calculate_natal_chart", arguments: { date: "1990-03-14", time: "06:40", place: "Pune, India" } });
  const s = r.structuredContent;
  console.log(label, client.getNegotiatedProtocolVersion?.() ?? client.transport?.protocolVersion, tools.length, "tools", r.isError ? r.content[0].text : `${s.birth.place} ${s.birth.timezone} | ${s.ascendant.sign} rising, Moon ${s.planets.Moon.nakshatra} ${s.planets.Moon.pada}`);
  await client.close();
}
