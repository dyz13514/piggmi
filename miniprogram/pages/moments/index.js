const { createListPage } = require('../../services/journal-pages.js');
Page(createListPage('moment', wx, () => getApp()));
