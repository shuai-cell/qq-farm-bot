// Both the decoder and the wire auditor need the exact same service/method pairs.
const pkg = 'gamepb.solartermspb';
const methods = {
    SolarTermsService: ['GetSolarTermsRedDot', 'GetSolarTerms', 'ClaimSolarTerms'],
    SolarTermsV2Service: ['GetSolarTermsV2RedDot', 'GetSolarTermsV2', 'ClaimSolarTermsV2', 'AnswerSolarTerms', 'ClaimSolarSeason'],
};

module.exports = Object.fromEntries(Object.entries(methods).flatMap(([service, names]) =>
    names.map(name => [`${pkg}.${service}.${name}`, [`${pkg}.${name}Request`, `${pkg}.${name}Reply`]]),
));
