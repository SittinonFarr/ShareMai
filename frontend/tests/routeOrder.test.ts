import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ROUTE_SLOTS,
  extractFolderName,
  getRouteSlot,
} from '../src/utils/routeOrder.ts';

describe('routeOrder', () => {
  describe('getRouteSlot', () => {
    it('maps / and fallback paths to the dashboard slot', () => {
      assert.equal(getRouteSlot('/'), ROUTE_SLOTS.dashboard);
      assert.equal(getRouteSlot('/unknown'), ROUTE_SLOTS.dashboard);
    });

    it('maps /create and legacy /upload paths to the create slot', () => {
      assert.equal(getRouteSlot('/create'), ROUTE_SLOTS.create);
      assert.equal(getRouteSlot('/create/'), ROUTE_SLOTS.create);
      assert.equal(getRouteSlot('/upload'), ROUTE_SLOTS.create);
      assert.equal(getRouteSlot('/upload/new'), ROUTE_SLOTS.create);
    });

    it('maps /search paths to the search slot', () => {
      assert.equal(getRouteSlot('/search'), ROUTE_SLOTS.search);
      assert.equal(getRouteSlot('/search/'), ROUTE_SLOTS.search);
    });

    it('maps /folder/:name paths to the folder slot', () => {
      assert.equal(getRouteSlot('/folder/demo-1'), ROUTE_SLOTS.folder);
      assert.equal(getRouteSlot('/folder/demo-1/'), ROUTE_SLOTS.folder);
      assert.equal(getRouteSlot('/folder/my%20folder'), ROUTE_SLOTS.folder);
    });
  });

  describe('extractFolderName', () => {
    it('extracts and decodes folder name from /folder/:name', () => {
      assert.equal(extractFolderName('/folder/demo-1'), 'demo-1');
      assert.equal(extractFolderName('/folder/demo-1/'), 'demo-1');
      assert.equal(extractFolderName('/folder/team%20files'), 'team files');
    });

    it('returns null for non-folder paths', () => {
      assert.equal(extractFolderName('/'), null);
      assert.equal(extractFolderName('/create'), null);
      assert.equal(extractFolderName('/search'), null);
      assert.equal(extractFolderName('/folder'), null);
      assert.equal(extractFolderName('/folder/'), null);
    });

    it('returns raw segment when percent-encoding is malformed', () => {
      assert.equal(extractFolderName('/folder/%E0%A4%A'), '%E0%A4%A');
    });
  });
});
