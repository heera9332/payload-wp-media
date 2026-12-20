import type { Field, GroupField } from 'payload'

import { DEFAULT_FIELD_NAME } from '../constants.js'

/**
 * Creates the nested `wordpress` metadata group field attached to the target Payload Media collection.
 * Credentials are never stored in Payload documents.
 */
export function createWordPressMediaField(fieldName: string = DEFAULT_FIELD_NAME): GroupField {
  return {
    name: fieldName,
    type: 'group',
    admin: {
      description: 'Metadata synchronized with the external WordPress Media Library.',
    },
    fields: [
      {
        type: 'row',
        fields: [
          {
            name: 'attachmentId',
            type: 'number',
            admin: {
              readOnly: true,
              width: '30%',
            },
            index: true,
            label: 'Attachment ID',
            unique: true,
          },
          {
            name: 'slug',
            type: 'text',
            admin: {
              readOnly: true,
              width: '35%',
            },
            label: 'WordPress Slug',
          },
          {
            name: 'date',
            type: 'text',
            admin: {
              readOnly: true,
              width: '35%',
            },
            label: 'WordPress Date',
          },
        ],
      },
      {
        name: 'url',
        type: 'text',
        admin: {
          readOnly: true,
        },
        label: 'WordPress URL',
      },
      {
        type: 'row',
        fields: [
          {
            name: 'filename',
            type: 'text',
            admin: {
              readOnly: true,
              width: '50%',
            },
            label: 'Filename',
          },
          {
            name: 'mimeType',
            type: 'text',
            admin: {
              readOnly: true,
              width: '50%',
            },
            label: 'MIME Type',
          },
        ],
      },
      {
        name: 'altText',
        type: 'text',
        label: 'Alt Text',
      },
      {
        name: 'caption',
        type: 'textarea',
        label: 'Caption',
      },
      {
        name: 'description',
        type: 'textarea',
        label: 'Description',
      },
      {
        name: 'sizes',
        type: 'group',
        admin: {
          description: 'WordPress-generated responsive image size URLs.',
        },
        fields: [
          {
            name: 'thumbnail',
            type: 'text',
            admin: { readOnly: true },
            label: 'Thumbnail URL',
          },
          {
            name: 'medium',
            type: 'text',
            admin: { readOnly: true },
            label: 'Medium URL',
          },
          {
            name: 'mediumLarge',
            type: 'text',
            admin: { readOnly: true },
            label: 'Medium Large URL',
          },
          {
            name: 'large',
            type: 'text',
            admin: { readOnly: true },
            label: 'Large URL',
          },
          {
            name: 'full',
            type: 'text',
            admin: { readOnly: true },
            label: 'Full URL',
          },
        ],
        label: 'Generated Sizes',
      },
      {
        name: 'syncedAt',
        type: 'text',
        admin: {
          readOnly: true,
        },
        label: 'Last Synced At',
      },
    ],
    label: 'WordPress Media',
  }
}

export function hasWordPressField(
  fields: Field[],
  fieldName: string = DEFAULT_FIELD_NAME,
): boolean {
  return fields.some((field) => 'name' in field && field.name === fieldName)
}
