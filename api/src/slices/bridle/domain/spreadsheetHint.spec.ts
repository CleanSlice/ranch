import { SPREADSHEET_HINT } from './attachment.constants';

/**
 * The hint is the only place the model is told how to get past the preview,
 * and it is read at the moment the file arrives — the moment it decides how
 * to answer a numeric question. If it names a tool that is not in the model's
 * list, the instruction is unfollowable and the model improvises from the
 * preview instead (CLEAN-85).
 */
describe('SPREADSHEET_HINT', () => {
  it('names the tool', () => {
    expect(SPREADSHEET_HINT).toContain('query_attachment');
  });

  it('warns that the runtime may prefix it with the MCP server name', () => {
    // runtime/src/slices/setup/mcp/data/mcp.gateway.ts registers every MCP
    // tool as `${serverName}__${tool.name}`, so the bare name alone is not
    // callable. Every agent gets it from the one Ranch server now
    // (RANCH-120); a pod that has not restarted since still holds it under
    // the name of the row it was started with, so the hint names the shape
    // and tells the agent to call whichever name is there.
    expect(SPREADSHEET_HINT).toContain('Ranch__query_attachment');
    expect(SPREADSHEET_HINT).toContain('call whichever name is there');
  });

  it('still says the inlined content is only a preview', () => {
    expect(SPREADSHEET_HINT).toContain('preview');
  });

  it('stays short enough to ride along on every attachment', () => {
    expect(SPREADSHEET_HINT.length).toBeLessThan(500);
  });
});
