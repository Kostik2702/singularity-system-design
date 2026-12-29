import type { ValueOf } from '@/common/types/shared/value-of';
import type { MODEL_OP_ERROR } from '@/common/constants/model/model-op-error';

export type ModelOpErrorCode = ValueOf<typeof MODEL_OP_ERROR>;
