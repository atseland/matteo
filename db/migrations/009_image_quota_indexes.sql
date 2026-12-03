-- Quota sums per user can be answered from the index alone.
CREATE INDEX images_user_size_idx ON images (user_id) INCLUDE (byte_size);

-- The nightly cleanup finds old uploads by age, and checks whether a message refers to each one.
CREATE INDEX images_created_at_idx ON images (created_at);
CREATE INDEX messages_image_id_idx ON messages (image_id) WHERE image_id IS NOT NULL;
