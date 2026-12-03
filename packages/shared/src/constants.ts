import type { MasterDrug } from './types';

/**
 * DynamoDB Table Names
 */
export const TABLE_NAMES = {
  FACILITIES: 'Meditory_Facilities',
  WORKERS: 'Meditory_Workers',
  INVENTORY: 'Meditory_Inventory',
  AUDIT_LOGS: 'Meditory_AuditLogs',
  REQUISITIONS: 'Meditory_Requisitions',
} as const;

/**
 * Secondary Indexes
 */
export const INDEX_NAMES = {
  INVENTORY_BY_DRUG: 'DrugLookupIndex', // To find which clinics have a specific medicine
  REQUISITIONS_BY_DONOR: 'DonorRequisitionIndex',
  REQUISITIONS_BY_REQUESTER: 'RequesterRequisitionIndex',
} as const;

/**
 * Standard Stock Statuses
 */
export const STOCK_STATUS = {
  IN_STOCK: 'IN_STOCK',
  LOW_STOCK: 'LOW_STOCK',
  OUT_OF_STOCK: 'OUT_OF_STOCK',
} as const;

export type StockStatus = (typeof STOCK_STATUS)[keyof typeof STOCK_STATUS];

/**
 * Indian Public Health Standards (IPHS) Medicine Priority Tiers
 */
export const DRUG_TIER = {
  EMERGENCY: 'EMERGENCY', // Anti-Snake Venom, Anti-Rabies Vaccine, Adrenaline
  ESSENTIAL: 'ESSENTIAL', // ORS, Paracetamol, Amoxicillin, Metformin
  ROUTINE: 'ROUTINE',     // Multivitamins, Antacids, Iron-Folic Acid
} as const;

export type DrugTier = (typeof DRUG_TIER)[keyof typeof DRUG_TIER];

/**
 * Facility Types according to National Health Mission (NHM)
 */
export const FACILITY_TYPE = {
  SUB_CENTRE: 'SUB_CENTRE',
  PHC: 'PHC', // Primary Health Centre
  CHC: 'CHC', // Community Health Centre
} as const;

export type FacilityType = (typeof FACILITY_TYPE)[keyof typeof FACILITY_TYPE];

/**
 * Inventory Mutation Audit Actions
 */
export const AUDIT_ACTION = {
  DISPENSE: 'DISPENSE',
  RESTOCK: 'RESTOCK',
  ADJUSTMENT: 'ADJUSTMENT',
} as const;

export type AuditAction = (typeof AUDIT_ACTION)[keyof typeof AUDIT_ACTION];

/**
 * Inter-Clinic Requisition Statuses
 */
export const REQUISITION_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  IN_TRANSIT: 'IN_TRANSIT',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;

export type RequisitionStatus = (typeof REQUISITION_STATUS)[keyof typeof REQUISITION_STATUS];

/**
 * Inter-Clinic Requisition Urgency Tiers
 */
export const REQUISITION_URGENCY = {
  EMERGENCY: 'EMERGENCY',
  ESSENTIAL: 'ESSENTIAL',
  ROUTINE: 'ROUTINE',
} as const;

export type RequisitionUrgency = (typeof REQUISITION_URGENCY)[keyof typeof REQUISITION_URGENCY];

/**
 * Canonical Master Drug Catalog (Single Source of Truth across API, Seed & Web)
 */
export const CANONICAL_DRUG_CATALOG: MasterDrug[] = [
  {
    id: 'DRUG-ASV-01',
    genericName: 'Polyvalent Anti-Snake Venom Serum',
    commonNames: ['Anti-Snake Venom', 'ASV', 'Snakebite injection'],
    category: 'Antidotes & Antivenoms',
    form: '10ml Injection Vial',
    tier: DRUG_TIER.EMERGENCY,
    isCritical: true,
    defaultThreshold: 5,
  },
  {
    id: 'DRUG-ARV-02',
    genericName: 'Anti-Rabies Vaccine (Purified Chick Embryo)',
    commonNames: ['Anti-Rabies Vaccine', 'ARV', 'Dog bite vaccine'],
    category: 'Vaccines & Immunoglobulins',
    form: '1ml Injection Vial',
    tier: DRUG_TIER.EMERGENCY,
    isCritical: true,
    defaultThreshold: 10,
  },
  {
    id: 'DRUG-ORS-03',
    genericName: 'Oral Rehydration Salts (WHO Formula)',
    commonNames: ['ORS', 'Electral'],
    category: 'Electrolytes & Fluids',
    form: '20.5g Powder Packet',
    tier: DRUG_TIER.ESSENTIAL,
    isCritical: false,
    defaultThreshold: 50,
  },
  {
    id: 'DRUG-PCM-04',
    genericName: 'Paracetamol Tablets',
    commonNames: ['Paracetamol', 'PCM', 'Crocin'],
    category: 'Analgesics & Antipyretics',
    form: '500mg Tablet',
    tier: DRUG_TIER.ESSENTIAL,
    isCritical: false,
    defaultThreshold: 100,
  },
  {
    id: 'DRUG-ADR-05',
    genericName: 'Adrenaline Injection (1:1000)',
    commonNames: ['Adrenaline', 'Epinephrine'],
    category: 'Cardiovascular & Anaphylaxis',
    form: '1mg/ml Ampoule',
    tier: DRUG_TIER.EMERGENCY,
    isCritical: true,
    defaultThreshold: 5,
  },
  {
    id: 'DRUG-AMX-06',
    genericName: 'Amoxicillin Capsules',
    commonNames: ['Amoxicillin', 'Mox'],
    category: 'Antimicrobials',
    form: '500mg Capsule',
    tier: DRUG_TIER.ESSENTIAL,
    isCritical: false,
    defaultThreshold: 50,
  },
];

