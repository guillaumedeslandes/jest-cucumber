import { ParsedFeature } from './models';
import { matchSteps } from './validation/step-definition-validation';
import { createDefineFeature, type StepsDefinitionCallbackFunctionWithContext } from './feature-definition-creation';
import { generateStepCode } from './code-generation/step-generation';
import { applyTagFilters } from './tag-filtering';

const globalSteps: Array<{ stepMatcher: string | RegExp; stepFunction: () => unknown }> = [];

const registerStep = (stepMatcher: string | RegExp, stepFunction: () => unknown) => {
  globalSteps.push({ stepMatcher, stepFunction });
};

export const createAutoBindSteps = () => {
  const defineFeature = createDefineFeature();

  return <C extends NonNullable<unknown> = NonNullable<unknown>>(
    parsedFeatures: ParsedFeature | ParsedFeature[],
    stepDefinitions: StepsDefinitionCallbackFunctionWithContext<C>[],
  ) => {
    let features = parsedFeatures;
    if (!Array.isArray(features)) {
      features = [features];
    }

    const context = {} as C;

    stepDefinitions.forEach(stepDefinitionCallback => {
      stepDefinitionCallback({
        defineStep: registerStep,
        given: registerStep,
        when: registerStep,
        then: registerStep,
        and: registerStep,
        but: registerStep,
        pending: () => {
          // Nothing to do
        },
        context,
      });
    });

    const errors: string[] = [];

    features.forEach(feature => {
      // Apply tag filters to mark scenarios as skipped
      const filteredFeature = applyTagFilters(feature);

      defineFeature(filteredFeature, test => {
        const scenarioOutlineScenarios = filteredFeature.scenarioOutlines.map(scenarioOutline => ({
          ...scenarioOutline.scenarios[0],
          // we need to use the original title with un-expanded placeholders,
          // otherwise it will try to match the expanded version in the feature file and fail.
          title: scenarioOutline.title,
          // Preserve the skipped flag from the outline
          skippedViaTagFilter: scenarioOutline.skippedViaTagFilter,
        }));

        const scenarios = [...filteredFeature.scenarios, ...scenarioOutlineScenarios];

        scenarios.forEach(scenario => {
          test(scenario.title, options => {
            // Skip step binding for scenarios that don't match the tag filter
            // They will still appear as "skipped" in Jest output via defineFeature
            if (scenario.skippedViaTagFilter) {
              return;
            }

            scenario.steps.forEach((step, stepIndex) => {
              const matches = globalSteps.filter(globalStep => matchSteps(step.stepText, globalStep.stepMatcher));

              if (matches.length === 1) {
                const match = matches[0];

                options.defineStep(match.stepMatcher, match.stepFunction);
              } else if (matches.length === 0) {
                const stepCode = generateStepCode(scenario.steps, stepIndex, false);
                errors.push(
                  `No matching step found for step "${step.stepText}" in scenario "${scenario.title}" in feature "${feature.title}". Please add the following step code: \n\n${stepCode}`,
                );
              } else {
                const matchingCode = matches.map(
                  match => `${match.stepMatcher.toString()}\n\n${match.stepFunction.toString()}`,
                );
                errors.push(
                  `${matches.length} step definition matches were found for step "${step.stepText}" in scenario "${scenario.title}" in feature "${feature.title}". Each step can only have one matching step definition. The following step definition matches were found:\n\n${matchingCode.join('\n\n')}`,
                );
              }
            });
          });
        });
      });
    });

    if (errors.length) {
      throw new Error(errors.join('\n\n'));
    }
  };
};
