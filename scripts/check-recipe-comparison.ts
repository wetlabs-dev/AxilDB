import assert from 'node:assert/strict'
import { compareRecipes, type ComparableRecipe } from '../lib/recipe-comparison'
const base:ComparableRecipe={id:'one',applicationMethod:'ROOT_DRENCH',waterVolume:'1',waterVolumeUnit:'L',safetyNotes:null,seasonalNotes:null,products:[{productId:'product',amount:'1',unit:'G'}]}
const compare=(change:Partial<ComparableRecipe>,tolerance=0)=>compareRecipes(base,{...base,id:'two',...change},tolerance)
assert.equal(compare({}).classification,'IDENTICAL')
assert.equal(compare({products:[{productId:'product',amount:'1000',unit:'MG'}]}).classification,'EQUIVALENT')
assert.equal(compare({waterVolume:'1000',waterVolumeUnit:'ML'}).classification,'EQUIVALENT')
assert.equal(compare({products:[{productId:'product',amount:'1.01',unit:'G'}]},2).classification,'NEAR')
assert.equal(compare({products:[{productId:'product',amount:'1.01',unit:'G'}]}).classification,'DIFFERENT')
assert.equal(compare({products:[{productId:'other-brand',amount:'1',unit:'G'}]}).classification,'DIFFERENT')
assert.equal(compare({waterVolume:null}).classification,'INCOMPLETE')
assert.equal(compare({products:[{productId:'product',amount:'a teaspoon',unit:'G'}]}).classification,'INCOMPLETE')
assert.equal(compare({products:[{productId:'product',amount:'1',unit:'TSP'}]}).classification,'AMBIGUOUS')
assert.equal(compare({products:[{productId:'product',amount:'1',unit:'ML'}]}).classification,'DIFFERENT')
assert.equal(compare({applicationMethod:'FOLIAR'}).classification,'DIFFERENT')
assert.equal(compare({safetyNotes:'Restricted plants'}).classification,'DIFFERENT')
assert.equal(compare({dilutionInstructions:'Only under particular conditions'}).classification,'DIFFERENT')
assert.equal(compare({products:[]}).classification,'INCOMPLETE')
console.log('Recipe comparison checks passed: identity, metric equivalents, explicit tolerance, brand identity, incompleteness, ambiguous spoons, mass/volume separation, methods and restrictions.')
