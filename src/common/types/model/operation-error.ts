import type { ValueOf } from '../shared/value-of';
import type { MODEL_OP_ERROR } from '../../constants/model/model-op-error';

export type ModelOpErrorCode = ValueOf<typeof MODEL_OP_ERROR>;
