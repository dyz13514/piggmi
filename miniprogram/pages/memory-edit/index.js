const { createEditPage } = require('../../services/journal-pages.js');
Page(createEditPage('memory', wx, () => getApp()));
