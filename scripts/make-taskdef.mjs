// Turns a live task definition into a deployable template for CodeDeploy.
// Usage: node scripts/make-taskdef.mjs <input.json> <output.json> <containerName>
import { readFileSync, writeFileSync } from 'node:fs';

// Fields ECS returns on describe but rejects on register.
const READ_ONLY_FIELDS = [
  'taskDefinitionArn',
  'revision',
  'status',
  'requiresAttributes',
  'compatibilities',
  'registeredAt',
  'registeredBy',
  'deregisteredAt',
];

const [, , inputPath, outputPath, containerName] = process.argv;
if (!inputPath || !outputPath || !containerName) {
  console.error('usage: make-taskdef.mjs <input.json> <output.json> <containerName>');
  process.exit(2);
}

const taskDefinition = JSON.parse(readFileSync(inputPath, 'utf8'));
for (const field of READ_ONLY_FIELDS) {
  delete taskDefinition[field];
}

const app = taskDefinition.containerDefinitions.find(
  (container) => container.name === containerName,
);
if (!app) {
  console.error(`container "${containerName}" not found in task definition`);
  process.exit(1);
}
// CodePipeline replaces this placeholder with the freshly pushed image URI.
app.image = '<IMAGE1_NAME>';

writeFileSync(outputPath, JSON.stringify(taskDefinition, null, 2));
