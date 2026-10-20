const { createWishEditPage } = require('../../services/wish-editor.js');
Page(createWishEditPage(wx, () => getApp()));
