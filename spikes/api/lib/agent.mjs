import { agentApiBaseForValue, resolveAgentKeyValue } from '../../../app/agent-key.ts';
import { BASE, client } from './api.mjs';

export function spikeAgentConfig() {
  const value = process.env.PIXELLAB_API_KEY_AGENT_DEV;
  return {
    key: resolveAgentKeyValue(value, process.env),
    base: agentApiBaseForValue(value) ?? BASE,
  };
}

export function spikeAgentClient(log) {
  const { key, base } = spikeAgentConfig();
  return key ? client({ key, base, log }) : null;
}
