// Extends app.json so dropping mobile/google-services.json into mobile/ automatically activates Android FCM push.
const fs = require("fs");
const path = require("path");
const base = require("./app.json");

module.exports = () => {
  const config = { ...base.expo, android: { ...base.expo.android } };
  if (fs.existsSync(path.join(__dirname, "google-services.json"))) {
    config.android.googleServicesFile = "./google-services.json";
  }
  return config;
};
