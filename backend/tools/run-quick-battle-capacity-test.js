process.env.NEXIRA_QB_CAPACITY_TEST = '1';

const { run } = require('jest');

run([
  '--runInBand',
  'src/modules/quick-battle/quick-battle-question-generation.integration.spec.ts',
  '-t',
  'profiles 25, 50, and 100 concurrent Quick Battle matches through all workers',
]);
