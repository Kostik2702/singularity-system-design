import type { ContractFormKey } from '../../common/types/model/contracts/contract';
import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import type { ContractFormRules } from '../../common/types/editor/contract-values';
import { CONTRACT_VALUE_KIND } from '../../common/constants/editor/contract-value-kind';
import { MODEL_OP_ERROR } from '../../common/constants/model/model-op-error';
import { ModelError } from '../../model/ops';
import { CONTRACT_FORM_WRITE_KEYS } from '../../model/contracts/light';
import { contentAt, fits } from './contract-value-forms';
import { assertJson, isPlainObject } from './contract-value-json';
import { valueKindOf } from './contract-value-kinds';

export { valueKindOf };

/**
 * A key is not stepped to from a key that holds a list or a single value: when that key is not there yet, the
 * model would create an object in its place. Throws `invalid_path`.
 */
function assertKeySteps(path: ContractPath): void {
  for (let i = 1; i < path.length; i += 1) {
    if (typeof path[i] !== 'string' || typeof path[i - 1] !== 'string') {
      continue;
    }

    const kind = valueKindOf(path.slice(0, i));

    if (kind !== null && kind !== CONTRACT_VALUE_KIND.object) {
      throw new ModelError(
        MODEL_OP_ERROR.invalidPath,
        `The key "${String(path[i - 1])}" holds no key "${String(path[i])}": its kind is "${kind}"`,
      );
    }
  }
}

/**
 * `addContractPart` takes only a path to a list among the keys of the table (a key outside it is not judged): the
 * model would create a list at a missing key of any kind. The part is a plain object in any list, and an item the
 * form reads in a list of the table: the rule is that of `assertContractValue`. The id of the part itself is the
 * model's to judge (`invalid_id`, `duplicate_id`), so a right one stands in for it here. Throws `invalid_path`.
 */
export function assertContractPart(path: ContractPath, part: unknown, form?: string): void {
  assertKeySteps(path);
  const kind = valueKindOf(path);

  if (kind !== null && kind !== CONTRACT_VALUE_KIND.list) {
    throw new ModelError(
      MODEL_OP_ERROR.invalidPath,
      `The key "${String(path[path.length - 1])}" holds no parts: its kind is "${kind}"`,
    );
  }

  const key = String(path[path.length - 1]);
  const refused = () =>
    new ModelError(MODEL_OP_ERROR.invalidPath, `The key "${key}" takes a part that the form reads`);

  if (!isPlainObject(part)) {
    throw refused();
  }

  // before the contents are read: a getter is not to be called
  assertJson(part, key);

  if (contentAt(path, form)?.([{ ...part, id: 'part' }]) === false) {
    throw refused();
  }
}

/**
 * `addContract` takes a whole contract: every required key of its form is there, and every key of the form that it
 * has holds a value of its kind, with contents the form reads. Nothing is cleared here, so `''` is no list, object
 * or direction. A key the form does not know is not judged (the forms are loose), nor is a contract of a newer
 * form (a text that names none of the forms); the id is the model's to judge. Every contract holds data of JSON
 * only, whatever its form. `required` are the required keys by
 * form, passed in: this file is not to import them (NFR-07). Throws `invalid_path`, the message names the key.
 */
export function assertContract(
  contract: unknown,
  required: Readonly<Record<ContractFormKey, readonly string[]>>,
): void {
  if (!isPlainObject(contract)) {
    throw new ModelError(MODEL_OP_ERROR.invalidPath, 'A contract is a plain object');
  }

  // a contract of a newer form too, and before any of its values is read
  assertJson(contract, 'contract', null);
  const form = contract['form'];

  if (typeof form !== 'string') {
    throw new ModelError(MODEL_OP_ERROR.invalidPath, 'The key "form" of a contract takes a text');
  }

  if (!Object.hasOwn(CONTRACT_FORM_WRITE_KEYS, form)) {
    return;
  }

  const known = form as ContractFormKey;
  const rules: ContractFormRules = { form: known, requiredKeys: required[known] };

  for (const key of CONTRACT_FORM_WRITE_KEYS[known]) {
    if (key === 'id' || key === 'form') {
      continue;
    }

    assertContractKey(rules, key, contract[key]);
  }
}

/** A key of the form in a whole contract: a required one is there, and one that is there holds what the form reads. */
function assertContractKey(
  { form, requiredKeys }: ContractFormRules,
  key: string,
  value: unknown,
): void {
  if (value === undefined) {
    if (requiredKeys.includes(key)) {
      throw new ModelError(
        MODEL_OP_ERROR.invalidPath,
        `A contract of the form "${form}" needs the key "${key}"`,
      );
    }

    return;
  }

  const kind = valueKindOf([key]);

  if (kind !== null && (!fits(kind, value) || contentAt([key], form)?.(value) === false)) {
    throw new ModelError(
      MODEL_OP_ERROR.invalidPath,
      `The key "${key}" takes a value of the kind "${kind}" that the form reads`,
    );
  }
}

/**
 * `setContractValue` takes only a value of the type of its key (7.4): a text, a flag, a number, a direction, a
 * list or an object by the key; the items of a list and the fields of an object must be what the form reads (a
 * field block of fields, and so on), as the strict schema of the form reads them. `''` and `undefined` clear a
 * key and are the model's to judge. Throws `invalid_path`, as the model does for a path it cannot follow, so the
 * command is refused before anything is written. `form` is the form of the contract the path points into, when
 * it is known: the same key of two forms may hold different items. A path the keys cannot follow is refused too,
 * a blank value or not.
 */
export function assertContractValue(path: ContractPath, value: unknown, form?: string): void {
  assertKeySteps(path);
  // before the value is read by the checks of its key
  assertJson(value, String(path[path.length - 1]));
  assertContractValueType(path, value);
  const kind = valueKindOf(path);
  const hasContents = kind === CONTRACT_VALUE_KIND.list || kind === CONTRACT_VALUE_KIND.object;

  if (isBlank(value) || !hasContents) {
    return;
  }

  if (contentAt(path, form)?.(value) === false) {
    throw new ModelError(
      MODEL_OP_ERROR.invalidPath,
      `The key "${String(path[path.length - 1])}" takes ${kind === CONTRACT_VALUE_KIND.list ? 'items' : 'fields'} that the form reads`,
    );
  }
}

/** Only the type of the value by its key, for a contract that is not found: the contents are the form's to judge. */
export function assertContractValueType(path: ContractPath, value: unknown): void {
  if (isBlank(value)) {
    return;
  }

  const kind = valueKindOf(path);

  if (kind !== null && !fits(kind, value)) {
    throw new ModelError(
      MODEL_OP_ERROR.invalidPath,
      `The key "${String(path[path.length - 1])}" takes a value of the kind "${kind}"`,
    );
  }
}

/** `''` and `undefined` clear a key: there is nothing to judge in them. */
function isBlank(value: unknown): boolean {
  return value === undefined || value === '';
}
