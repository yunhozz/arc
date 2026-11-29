import {parseToml} from '../../models/config.mjs';
import {TargetConfigurationError} from '../../installer/target-errors.mjs';

function frontmatterValue(line, key) {
  const prefix = `${key}: `;
  if (!line?.startsWith(prefix)) {
    throw new TargetConfigurationError(`Expected Codex agent frontmatter key: ${key}`);
  }

  const value = line.slice(prefix.length);
  if (!value || value !== value.trim() || /[\p{Cc}\u2028\u2029]/u.test(value)
    || value.includes(': ') || value.includes(' #') || /^["'[\]{},%@`!&*|>]|^[-?:]\s/u.test(value)) {
    throw new TargetConfigurationError(`Invalid Codex agent frontmatter value: ${key}`);
  }
  return value;
}

export function compile(bytes, role) {
  let source;
  try {
    source = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  } catch (cause) {
    throw new TargetConfigurationError('Codex agent template must be valid UTF-8', {cause});
  }
  if (/[\u0000-\u0008\u000b-\u001f\u007f\ufeff]/u.test(source)) {
    throw new TargetConfigurationError('Codex agent template contains a forbidden character');
  }

  const [opening, nameLine, descriptionLine, closing, separator, ...bodyLines] = source.split('\n');
  if (opening !== '---' || closing !== '---' || separator !== '') {
    throw new TargetConfigurationError('Invalid Codex agent frontmatter fences or body separator');
  }
  const name = frontmatterValue(nameLine, 'name');
  const description = frontmatterValue(descriptionLine, 'description');
  if (name !== role || !/^arc_(scouter|architect|planner|implementer|tester|reviewer)$/.test(name)) {
    throw new TargetConfigurationError('Codex agent template name must match a supported role');
  }
  if (!bodyLines[0] || bodyLines.at(-1) !== '') {
    throw new TargetConfigurationError('Codex agent template requires a body after one blank line and a final LF');
  }

  const body = bodyLines.join('\n');
  const escapedBody = body.replaceAll('\\', '\\\\').replace(/"{3}/g, '""\\"');
  const output = `name = ${JSON.stringify(name)}\ndescription = ${JSON.stringify(description)}\n`
    + `developer_instructions = """\n${escapedBody}"""\n`;
  const expected = Object.entries({name, description, developer_instructions: body});
  let parsed;
  try {
    parsed = parseToml(output);
  } catch (cause) {
    throw new TargetConfigurationError('Generated Codex agent TOML could not be parsed', {cause});
  }
  if (Object.keys(parsed).length !== expected.length
    || expected.some(([key, value]) => !Object.hasOwn(parsed, key) || parsed[key] !== value)) {
    throw new TargetConfigurationError('Generated Codex agent TOML does not match the template');
  }
  return Buffer.from(output);
}
