// Central Joi schemas for request bodies (lightweight). If Joi not installed, could switch to express-validator only.
// Avoid heavy use; extend as needed.
try { var Joi = require('joi'); } catch (_) { Joi = null; }

const userSignupSchema = Joi && Joi.object({
  name: Joi.string().min(1).max(80).required(),
  phone: Joi.string().pattern(/^[0-9+]{6,20}$/).required()
}).unknown(false);

const driverSignupSchema = Joi && Joi.object({
  name: Joi.string().min(1).max(80).required(),
  phone: Joi.string().pattern(/^[0-9+]{6,20}$/).required(),
  productTypes: Joi.array().items(Joi.string().valid('standard','premium','van')).default(['standard'])
}).unknown(false);

const driverKycSchema = Joi && Joi.object({
  documents: Joi.array().items(Joi.object({
    type: Joi.string().min(2).max(40).required(),
    url: Joi.string().uri().required()
  })).min(1)
}).unknown(false);

const paymentInitiateSchema = Joi && Joi.object({
  rideId: Joi.string().length(24).hex().required(),
  method: Joi.string().valid('cash','card').required(),
  amount: Joi.number().positive().optional(),
  currency: Joi.string().length(3).uppercase().optional()
}).unknown(false);

const deliveryCreateSchema = Joi && Joi.object({
  pickup: Joi.object({ lat: Joi.number().required(), lng: Joi.number().required() }).required(),
  dropoff: Joi.object({ lat: Joi.number().required(), lng: Joi.number().required() }).required(),
  packageType: Joi.string().valid('small','medium','large','fragile','envelope').default('small'),
  instructions: Joi.string().max(300).allow('', null)
}).unknown(false);

const deliveryPatchSchema = Joi && Joi.object({
  dropoff: Joi.object({ lat: Joi.number().required(), lng: Joi.number().required() }),
  instructions: Joi.string().max(300).allow('', null)
}).unknown(false);

function validateJoi(schema, payload) {
  if (!schema) return { value: payload };
  const { error, value } = schema.validate(payload, { abortEarly: false, stripUnknown: true });
  if (error) {
    return { error: error.details.map(d => ({ msg: d.message, path: d.path.join('.') })) };
  }
  return { value };
}

module.exports = { userSignupSchema, driverSignupSchema, driverKycSchema, paymentInitiateSchema, deliveryCreateSchema, deliveryPatchSchema, validateJoi };