/**
 * Microservice Investigation Configuration for Dragon Board
 * 
 * This module configures the investigation-microservice skill to integrate
 * with Dragon Board's work item investigation feature.
 */

export const MICROSERVICE_INVESTIGATION_CONFIG = {
  skill: 'investigation-microservice',
  description: 'Investiguer en lecture seule un bug microservice/API REST',
  skillPath: 'skills/investigation-microservice/SKILL.md',
  
  /**
   * Response schema for microservice investigations
   * Must match the investigation-microservice skill output format
   */
  responseSchema: {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        description: 'Conclusion courte : cause principale et preuve (40 mots max)',
      },
      context: {
        type: 'object',
        properties: {
          microservice: { type: 'string' },
          endpoint: { type: 'string' },
          affectedEnvironment: { type: 'string' },
          workingEnvironment: { type: 'string' },
          expectedBehavior: { type: 'string' },
          observedBehavior: { type: 'string' },
          exampleIDs: { type: 'array', items: { type: 'string' } },
          observationTimestamp: { type: 'string' },
        },
        required: ['microservice', 'endpoint', 'affectedEnvironment'],
      },
      deploymentInfo: {
        type: 'object',
        properties: {
          affectedBranch: { type: 'string' },
          affectedCommit: { type: 'string' },
          commitMessage: { type: 'string' },
          commitAuthor: { type: 'string' },
          commitDate: { type: 'string' },
          pipelineUsed: { type: 'string' },
          lastDeploymentDate: { type: 'string' },
          baseURL: { type: 'string' },
        },
        required: ['affectedBranch', 'affectedCommit'],
      },
      failures: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            symptom: { type: 'string' },
            occurrences: { oneOf: [{ type: 'string' }, { type: 'number' }] },
            firstObserved: { type: 'string' },
            errorMessage: { type: 'string' },
            affectedEndpoints: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      rootCauses: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            description: { type: 'string' },
            status: { enum: ['confirmed', 'hypothesis'] },
            evidence: { type: 'object' },
            fix: { type: 'string' },
          },
          required: ['id', 'description', 'status'],
        },
      },
      codeReview: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            file: { type: 'string' },
            lines: { type: 'string' },
            status: { type: 'string' },
            findings: { type: 'string' },
          },
        },
      },
      proposedFix: {
        type: 'object',
        properties: {
          baseBranch: { type: 'string' },
          changes: { type: 'array' },
          tests: { type: 'array', items: { type: 'string' } },
          confidence: { enum: ['high', 'medium', 'low'] },
        },
        required: ['baseBranch', 'changes', 'confidence'],
      },
      decisions: { type: 'array', items: { type: 'string' } },
      unverified: { type: 'array', items: { type: 'string' } },
      nextSteps: { type: 'array', items: { type: 'string' } },
      limitations: { type: 'array', items: { type: 'string' } },
    },
    required: ['summary', 'context', 'deploymentInfo', 'failures', 'rootCauses', 'proposedFix', 'limitations'],
    additionalProperties: false,
  },

  /**
   * Mapping from microservice investigation fields to UI display
   */
  uiMapping: {
    summary: 'Diagnostic',
    context: 'Contexte du bug',
    deploymentInfo: 'Info déploiement',
    failures: 'Symptômes observés',
    rootCauses: 'Causes racines',
    codeReview: 'Examen du code',
    proposedFix: 'Correctif proposé',
    decisions: 'Décisions',
    unverified: 'Non vérifiés',
    nextSteps: 'Prochaines étapes',
    limitations: 'Limites',
  },

  /**
   * Required fields for valid investigation output
   */
  requiredFields: [
    'summary',
    'context',
    'deploymentInfo',
    'failures',
    'rootCauses',
    'proposedFix',
    'limitations',
  ],

  /**
   * Confidence levels and their visual indicators
   */
  confidenceLevels: {
    high: { label: 'Confirmée', color: '#10b981', icon: '✓' },
    medium: { label: 'Probable', color: '#f59e0b', icon: '?' },
    low: { label: 'Hypothèse', color: '#ef4444', icon: '!' },
  },

  /**
   * Status values for root causes
   */
  statusValues: {
    confirmed: { label: 'Confirmée', color: '#10b981' },
    hypothesis: { label: 'Hypothèse', color: '#f59e0b' },
  },
};

export default MICROSERVICE_INVESTIGATION_CONFIG;
