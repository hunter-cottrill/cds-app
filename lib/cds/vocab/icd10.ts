import { ICD10_ENTRIES } from "./icd10-data";
import { createKeywordVocabulary } from "./keywordVocabulary";

export const icd10Vocabulary = createKeywordVocabulary("ICD-10-CM", ICD10_ENTRIES);
