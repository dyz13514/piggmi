const { createEditPage } = require('../../services/journal-pages.js');
Page(createEditPage('moment', wx, () => getApp()));
